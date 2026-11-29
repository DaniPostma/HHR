"""Kaggle GPU server for Gemma 4 E4B Q4 (Q4_K_M) on T4 (OpenAI SSE API).

Designed to run as a Kaggle *script* kernel ("Save & Run All") with
Accelerator = GPU T4 x2 and Internet = On.

Primary path : llama-server (llama.cpp CUDA 12.8 prebuilt binary) +
               unsloth/gemma-4-E4B-it-GGUF (gemma-4-E4B-it-Q4_K_M.gguf, ~4.98 GB)
Fallback     : vLLM -> transformers + accelerate device_map="auto"

Serves http://127.0.0.1:8000 and exposes it through a Cloudflare quick tunnel.
Logs print:

    ENDPOINT=https://<random>.trycloudflare.com
    TOKEN=<random bearer token>
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import threading
import time
import urllib.request
import uuid
from pathlib import Path

MODEL = "google/gemma-4-E4B-it-Q4_K_M"
GGUF_REPO = "unsloth/gemma-4-E4B-it-GGUF"
GGUF_FILE = "gemma-4-E4B-it-Q4_K_M.gguf"
FALLBACK_HF_MODEL = "google/gemma-4-E4B-it"
CTX_SIZE = 16384
PORT = 8000
MAX_NEW_TOKENS = 2048
MAX_RUNTIME = 8 * 3600  # Kaggle caps sessions at 12 h; stop with time to spare
HEARTBEAT = 300

WORKDIR = Path("/kaggle/working")
WORKDIR.mkdir(parents=True, exist_ok=True)
CACHE_DIR = Path("/root/.cache/dxai")
CACHE_DIR.mkdir(parents=True, exist_ok=True)

TORCH = None
MODEL_OBJ = None
TOKENIZER = None
GPU_NAMES: list[str] = []
BACKEND = "none"
_GPU_LOCK = threading.Lock()


def log(*parts) -> None:
    print(f"[{time.strftime('%H:%M:%S')}]", *parts, flush=True)


# --------------------------------------------------------------------- setup
def pip_install(*pkgs: str, timeout: int = 900) -> None:
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "-q", "--no-cache-dir", *pkgs],
        check=True,
        timeout=timeout,
    )


def probe_gpus() -> None:
    global TORCH, GPU_NAMES
    import torch

    TORCH = torch
    if not torch.cuda.is_available():
        raise SystemExit("no GPU: set Accelerator = GPU T4 x2 in Kaggle settings")
    GPU_NAMES = [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())]
    for i, name in enumerate(GPU_NAMES):
        props = torch.cuda.get_device_properties(i)
        log(f"GPU {i}: {name} · {props.total_memory / 2**30:.0f} GiB")


def ensure_deps() -> None:
    for pkg in ("huggingface_hub", "hf_transfer"):
        try:
            __import__(pkg)
        except ImportError:
            pip_install(pkg)


# ---------------------------------------------------------- llama.cpp (Q4)
def _llama_release_urls() -> tuple[str, str]:
    fallback_tag = "b12651"
    llama_url = f"https://github.com/ggml-org/llama.cpp/releases/download/{fallback_tag}/llama-{fallback_tag}-bin-ubuntu-cuda-12.8-x64.tar.gz"
    cudart_url = f"https://github.com/ggml-org/llama.cpp/releases/download/{fallback_tag}/cudart-llama-{fallback_tag}-bin-ubuntu-cuda-12.8-x64.tar.gz"
    try:
        req = urllib.request.Request(
            "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=3",
            headers={"User-Agent": "dxai-kaggle/1.0"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            releases = json.loads(resp.read().decode("utf-8"))
        for rel in releases:
            assets = {a["name"]: a["browser_download_url"] for a in rel.get("assets", [])}
            l_match = next((u for n, u in assets.items() if n.startswith("llama-") and "bin-ubuntu-cuda-12.8-x64.tar.gz" in n), None)
            c_match = next((u for n, u in assets.items() if n.startswith("cudart-llama-") and "bin-ubuntu-cuda-12.8-x64.tar.gz" in n), None)
            if l_match and c_match:
                return l_match, c_match
    except Exception as exc:  # noqa: BLE001
        log("github release lookup fallback:", exc)
    return llama_url, cudart_url


def _download_and_extract(url: str, dest: Path) -> None:
    tgz = CACHE_DIR / Path(url).name
    log("downloading", Path(url).name)
    subprocess.run(["curl", "-fsSL", "-L", "-o", str(tgz), url], check=True, timeout=300)
    with tarfile.open(tgz, "r:gz") as tf:
        tf.extractall(dest)
    tgz.unlink(missing_ok=True)


def start_llama_server(token: str):
    """Install prebuilt llama-server CUDA 12.8 + pull Gemma 4 E4B Q4_K_M GGUF."""
    global BACKEND
    try:
        llama_dir = CACHE_DIR / "llama_bin"
        if not llama_dir.exists() or not any(llama_dir.rglob("llama-server")):
            shutil.rmtree(llama_dir, ignore_errors=True)
            llama_dir.mkdir(parents=True, exist_ok=True)
            llama_url, cudart_url = _llama_release_urls()
            _download_and_extract(cudart_url, llama_dir)
            _download_and_extract(llama_url, llama_dir)

        server_bin = next(llama_dir.rglob("llama-server"), None)
        if server_bin is None:
            log("llama-server binary not found in archive")
            return None
        server_bin.chmod(0o755)

        lib_dirs = {str(server_bin.parent)}
        for so in llama_dir.rglob("*.so*"):
            lib_dirs.add(str(so.parent))
        env = os.environ.copy()
        prev_ld = env.get("LD_LIBRARY_PATH", "")
        env["LD_LIBRARY_PATH"] = ":".join(sorted(lib_dirs)) + (f":{prev_ld}" if prev_ld else "")
        env["HF_HUB_ENABLE_HF_TRANSFER"] = "1"

        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
        from huggingface_hub import hf_hub_download

        log(f"downloading {GGUF_REPO}/{GGUF_FILE} (4.98 GB)...")
        gguf_path = hf_hub_download(
            repo_id=GGUF_REPO,
            filename=GGUF_FILE,
            local_dir=str(CACHE_DIR / "model"),
        )
        log("GGUF ready at:", gguf_path)

        cmd = [
            str(server_bin),
            "--model", str(gguf_path),
            "--alias", MODEL,
            "--host", "127.0.0.1",
            "--port", str(PORT),
            "--api-key", token,
            "--n-gpu-layers", "99",
            "--ctx-size", str(CTX_SIZE),
            "--flash-attn", "auto",
            "--jinja",
            "--parallel", "2",
        ]
        log("starting llama-server:", " ".join(cmd))
        proc = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, env=env
        )

        def pump() -> None:
            assert proc.stdout is not None
            for line in proc.stdout:
                log("llama:", line.rstrip())

        threading.Thread(target=pump, daemon=True).start()

        if wait_health(timeout=300):
            BACKEND = f"llama.cpp CUDA ({len(GPU_NAMES)}× T4 · Q4_K_M)"
            log("llama-server is up on GPU")
            return proc

        log("llama-server did not become healthy; exit code:", proc.poll())
        if proc.poll() is None:
            proc.terminate()
    except Exception as exc:  # noqa: BLE001
        log("llama-server startup failed:", exc)
    return None


# ------------------------------------------------------ transformers fallback
def load_transformers_model() -> None:
    global MODEL_OBJ, TOKENIZER, BACKEND
    for pkg in ("fastapi>=0.110", "uvicorn[standard]>=0.29", "transformers>=4.49", "accelerate"):
        try:
            __import__(pkg.split(">=")[0].split("[")[0])
        except ImportError:
            pip_install(pkg)

    from transformers import AutoModelForCausalLM, AutoTokenizer

    os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    log("loading fallback", FALLBACK_HF_MODEL, "with transformers")
    TOKENIZER = AutoTokenizer.from_pretrained(FALLBACK_HF_MODEL)
    MODEL_OBJ = AutoModelForCausalLM.from_pretrained(
        FALLBACK_HF_MODEL, device_map="auto", torch_dtype=TORCH.float16, low_cpu_mem_usage=True
    ).eval()
    BACKEND = f"transformers ({len(GPU_NAMES)} GPU)"
    log("transformers fallback ready")


async def stream_tokens(body: dict):
    from transformers import StoppingCriteria, StoppingCriteriaList, TextIteratorStreamer

    messages = body.get("messages") or [{"role": "user", "content": str(body.get("prompt") or "")}]
    max_new = max(1, min(int(body.get("max_new_tokens", 512)), MAX_NEW_TOKENS))
    temperature = max(0.0, min(float(body.get("temperature", 0.7)), 2.0))
    top_p = max(0.05, min(float(body.get("top_p", 0.95)), 1.0))

    template_kw = {"tokenize": False, "add_generation_prompt": True}
    if body.get("tools"):
        template_kw["tools"] = body["tools"]
    try:
        text = TOKENIZER.apply_chat_template(messages, **template_kw)
    except TypeError:
        template_kw.pop("tools", None)
        text = TOKENIZER.apply_chat_template(messages, **template_kw)

    inputs = TOKENIZER(text, return_tensors="pt").to("cuda:0")
    streamer = TextIteratorStreamer(TOKENIZER, skip_prompt=True, skip_special_tokens=True)
    stop = threading.Event()

    class _Stop(StoppingCriteria):
        def __call__(self, input_ids, scores, **kw):  # noqa: ANN001
            return stop.is_set()

    kwargs = {
        **inputs,
        "streamer": streamer,
        "max_new_tokens": max_new,
        "do_sample": temperature > 0,
        "temperature": max(temperature, 1e-5),
        "top_p": top_p,
        "pad_token_id": TOKENIZER.eos_token_id,
        "stopping_criteria": StoppingCriteriaList([_Stop()]),
    }

    loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue()
    started = time.perf_counter()

    def run_model() -> None:
        try:
            with _GPU_LOCK, TORCH.inference_mode():
                MODEL_OBJ.generate(**kwargs)
        except Exception as exc:  # noqa: BLE001
            loop.call_soon_threadsafe(q.put_nowait, ("error", f"{type(exc).__name__}: {exc}"))
        finally:
            streamer.end()

    def forward() -> None:
        for piece in streamer:
            if piece:
                loop.call_soon_threadsafe(q.put_nowait, ("token", piece))
        loop.call_soon_threadsafe(q.put_nowait, ("done", None))

    threading.Thread(target=run_model, daemon=True).start()
    threading.Thread(target=forward, daemon=True).start()

    chunk_id = f"chatcmpl-{uuid.uuid4().hex[:12]}"
    pieces: list[str] = []
    try:
        while True:
            kind, payload = await q.get()
            if kind == "done":
                break
            if kind == "error":
                yield {"error": {"message": payload}}
                return
            pieces.append(payload)
            yield {
                "id": chunk_id,
                "object": "chat.completion.chunk",
                "model": MODEL,
                "choices": [{"index": 0, "delta": {"content": payload}, "finish_reason": None}],
            }
    finally:
        stop.set()
        streamer.end()

    elapsed = time.perf_counter() - started
    out = "".join(pieces)
    completion_tokens = len(TOKENIZER(out, add_special_tokens=False)["input_ids"])
    prompt_tokens = int(inputs["input_ids"].shape[1])
    yield {
        "id": chunk_id,
        "object": "chat.completion.chunk",
        "model": MODEL,
        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
            "seconds": round(elapsed, 3),
            "tokens_per_second": round(completion_tokens / max(elapsed, 1e-9), 1),
            "gpu": ", ".join(GPU_NAMES) or "unknown",
        },
    }


def build_app(token: str):
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse, StreamingResponse

    app = FastAPI(title="dxai-gemma4-e4b-q4")

    @app.get("/health")
    def health() -> dict:
        return {"ok": True, "model": MODEL, "backend": BACKEND, "gpus": GPU_NAMES}

    @app.get("/v1/models")
    def models() -> dict:
        return {"object": "list", "data": [{"id": MODEL, "object": "model", "max_model_len": CTX_SIZE}]}

    @app.post("/v1/chat/completions")
    async def chat(body: dict, request: Request):
        if token and request.headers.get("authorization", "") != f"Bearer {token}":
            return JSONResponse({"error": {"message": "unauthorized"}}, status_code=401)
        if not body.get("messages") and not str(body.get("prompt") or "").strip():
            return JSONResponse({"error": {"message": "provide `messages` or `prompt`"}}, status_code=400)

        async def events():
            async for chunk in stream_tokens(body):
                yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"

        return StreamingResponse(events(), media_type="text/event-stream")

    return app


def start_transformers_server(token: str) -> None:
    import uvicorn

    load_transformers_model()
    app = build_app(token)
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning", access_log=False)
    )
    threading.Thread(target=server.run, daemon=True).start()
    if not wait_health(timeout=120):
        raise SystemExit("local server did not become healthy")


# -------------------------------------------------------------------- tunnel
CF_PATTERN = r"https://[-\w.]+\.trycloudflare\.com"
LH_PATTERN = r"https://[-\w.]+\.lhr\.life"


def read_tunnel_url(proc: subprocess.Popen, patterns: list[str], timeout: int = 120):
    deadline = time.time() + timeout
    while time.time() < deadline:
        line = proc.stdout.readline()
        if not line:
            if proc.poll() is not None:
                return None
            continue
        log("tunnel:", line.rstrip())
        for pattern in patterns:
            match = re.search(pattern, line)
            if match:
                return match.group(0)
    return None


def start_tunnel():
    try:
        binary = Path("/tmp/cloudflared")
        if not binary.exists():
            subprocess.run(
                [
                    "curl", "-fsSL", "-o", str(binary),
                    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
                ],
                check=True,
            )
            binary.chmod(0o755)
        proc = subprocess.Popen(
            [str(binary), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORT}"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        url = read_tunnel_url(proc, [CF_PATTERN])
        if url:
            return proc, url, "cloudflared"
        proc.kill()
    except Exception as exc:  # noqa: BLE001
        log("cloudflared failed:", exc)

    log("falling back to localhost.run tunnel")
    proc = subprocess.Popen(
        [
            "ssh", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
            "-o", "ServerAliveInterval=30", "-R", f"80:127.0.0.1:{PORT}",
            "nokey@localhost.run",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    url = read_tunnel_url(proc, [LH_PATTERN])
    return proc, url, "localhost.run" if url else "none"


def wait_health(timeout: int = 120) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=3) as resp:
                if resp.status == 200:
                    return True
        except Exception:  # noqa: BLE001
            time.sleep(2)
    return False


# ---------------------------------------------------------------------- main
def main() -> None:
    log("starting kaggle backend (2× T4 · Gemma 4 E4B Q4)")
    ensure_deps()
    probe_gpus()

    token = secrets.token_urlsafe(24)
    backend_proc = start_llama_server(token)

    if backend_proc is None:
        log("falling back to transformers")
        start_transformers_server(token)
    else:
        log("using backend:", BACKEND)

    proc, url, provider = start_tunnel()
    if not url:
        raise SystemExit("could not open a public tunnel")
    log(f"public tunnel via {provider}")

    print("=" * 72, flush=True)
    print(f"ENDPOINT={url}", flush=True)
    print(f"TOKEN={token}", flush=True)
    print(f"BACKEND={BACKEND}", flush=True)
    print("=" * 72, flush=True)
    (WORKDIR / "endpoint.txt").write_text(url + "\n")
    (WORKDIR / "connection.json").write_text(
        json.dumps({"endpoint": url, "token": token, "model": MODEL, "backend": BACKEND}) + "\n"
    )

    started = time.time()
    next_beat = started + HEARTBEAT
    while time.time() - started < MAX_RUNTIME:
        time.sleep(30)
        if proc.poll() is not None:
            log("tunnel died; reopening")
            proc, new_url, provider = start_tunnel()
            if new_url:
                url = new_url
                print(f"ENDPOINT={url}", flush=True)
                (WORKDIR / "endpoint.txt").write_text(url + "\n")
        if backend_proc is not None and backend_proc.poll() is not None:
            log("backend process exited; stopping so logs are easy to read")
            break
        if time.time() >= next_beat:
            log(f"alive {int((time.time() - started) / 60)} min · {BACKEND} · {url}")
            next_beat = time.time() + HEARTBEAT
    log("shutting down")


if __name__ == "__main__":
    main()
