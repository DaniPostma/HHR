"""Main DeepSeek / Claude / z.ai inspired HhrDesktopApp window."""

from __future__ import annotations

import json
import time
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox

from .bridge_client import BridgeClient
from .theme import THEME, PillButton, draw_rounded_box, pick_fonts
from .widgets import AssistantTurnCard


class HhrDesktopApp:
    """Minimal, calm DeepSeek/Claude-inspired desktop interface for HHR AI."""

    def __init__(
        self,
        root: tk.Tk,
        repo_root: Path,
        cwd: Path,
        model: str = "",
        thinking: str = "",
        compact: bool = False,
    ) -> None:
        self.root = root
        self.repo_root = repo_root
        self.cwd = cwd
        self.override_model = model
        self.override_thinking = thinking
        self.fonts = pick_fonts(root)

        self.root.title("⟐ HHR AI")
        self.root.geometry("980x700" if compact else "1220x820")
        self.root.minsize(780, 540)
        self.root.configure(bg=THEME["bg"])

        self.bridge = BridgeClient(repo_root=repo_root, cwd=cwd, thinking_override=thinking)
        self.is_running = False
        self.sidebar_open = not compact
        self.session_seq = 0
        pkg_version = "3.5.3"
        try:
            pkg_json = json.loads((repo_root / "package.json").read_text(encoding="utf-8"))
            if isinstance(pkg_json, dict) and pkg_json.get("version"):
                pkg_version = str(pkg_json["version"])
        except Exception:
            pass
        self.state: dict = {
            "version": pkg_version,
            "model": model or "kilo-auto/free",
            "mode": "build",
            "thinkingLevel": thinking or "hyper",
            "approvalMode": "auto",
            "cwd": str(cwd),
            "models": [model or "kilo-auto/free"],
        }

        self.sessions: list[dict] = [self._new_session_obj("New chat")]
        self.active_session_idx = 0
        self.active_assistant_card: AssistantTurnCard | None = None
        self.current_turn_thinking = ""
        self.placeholder_active = True

        self._build_ui()
        self.bridge.start()
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)
        self.root.bind_all("<MouseWheel>", self._on_mousewheel)
        self.root.bind_all("<Button-4>", lambda _e: self._scroll_feed(-3))
        self.root.bind_all("<Button-5>", lambda _e: self._scroll_feed(3))
        self.root.after(35, self._poll_queue)

    def _new_session_obj(self, title: str) -> dict:
        self.session_seq += 1
        return {"id": f"s_{int(time.time() * 1000)}_{self.session_seq}", "title": title, "turns": []}

    def _build_ui(self) -> None:
        self.container = tk.Frame(self.root, bg=THEME["bg"])
        self.container.pack(fill=tk.BOTH, expand=True)

        # ---- Left Sidebar ----
        self.sidebar = tk.Frame(self.container, bg=THEME["sidebar"], width=250)
        if self.sidebar_open:
            self.sidebar.pack(side=tk.LEFT, fill=tk.Y)
        self.sidebar.pack_propagate(False)

        sb_top = tk.Frame(self.sidebar, bg=THEME["sidebar"], padx=14, pady=14)
        sb_top.pack(fill=tk.X)
        tk.Label(sb_top, text="⟐  HHR", bg=THEME["sidebar"], fg=THEME["fg"], font=(self.fonts["ui"], 12, "bold")).pack(side=tk.LEFT)
        PillButton(
            sb_top,
            text="◧",
            command=self._toggle_sidebar,
            font=(self.fonts["ui"], 10),
            bg_parent=THEME["sidebar"],
            fill=THEME["sidebar"],
            hover_fill=THEME["sidebar_hover"],
            outline="",
            padx=8,
            height=28,
        ).pack(side=tk.RIGHT)

        new_chat_wrap = tk.Frame(self.sidebar, bg=THEME["sidebar"], padx=14)
        new_chat_wrap.pack(fill=tk.X, pady=(2, 12))
        PillButton(
            new_chat_wrap,
            text="＋  New chat",
            command=self._create_new_chat,
            font=(self.fonts["ui"], 9, "bold"),
            bg_parent=THEME["sidebar"],
            fill=THEME["surface"],
            hover_fill=THEME["sidebar_active"],
            fg=THEME["fg"],
            outline=THEME["border"],
            radius=12,
            padx=18,
            height=34,
        ).pack(fill=tk.X)

        tk.Label(
            self.sidebar,
            text="Chats",
            bg=THEME["sidebar"],
            fg=THEME["muted"],
            font=(self.fonts["ui"], 8, "bold"),
            anchor="w",
            padx=16,
        ).pack(fill=tk.X, pady=(4, 4))

        self.sessions_frame = tk.Frame(self.sidebar, bg=THEME["sidebar"], padx=10)
        self.sessions_frame.pack(fill=tk.BOTH, expand=True)
        self._render_sessions_list()

        sb_foot = tk.Frame(self.sidebar, bg=THEME["sidebar"], padx=14, pady=12)
        sb_foot.pack(fill=tk.X, side=tk.BOTTOM)
        tk.Frame(sb_foot, bg=THEME["border"], height=1).pack(fill=tk.X, pady=(0, 10))
        self.sb_meta_lbl = tk.Label(
            sb_foot,
            text="v3.5.2 · Hyper-Horizon",
            bg=THEME["sidebar"],
            fg=THEME["muted"],
            font=(self.fonts["ui"], 8),
            anchor="w",
        )
        self.sb_meta_lbl.pack(fill=tk.X)

        # ---- Main Canvas ----
        self.main = tk.Frame(self.container, bg=THEME["bg"])
        self.main.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)

        header = tk.Frame(self.main, bg=THEME["bg"], padx=18, pady=10)
        header.pack(fill=tk.X)

        self.open_sb_btn = PillButton(
            header,
            text="◧",
            command=self._toggle_sidebar,
            font=(self.fonts["ui"], 10),
            bg_parent=THEME["bg"],
            fill=THEME["bg"],
            hover_fill=THEME["surface"],
            outline="",
            padx=8,
            height=28,
        )

        self.model_pill = PillButton(
            header,
            text=f"{self.state['model']}  ▾",
            command=self._open_model_menu,
            font=(self.fonts["ui"], 9, "bold"),
            bg_parent=THEME["bg"],
            fill=THEME["bg"],
            hover_fill=THEME["surface"],
            fg=THEME["fg"],
            outline=THEME["border"],
            radius=14,
            padx=12,
            height=30,
        )
        if not self.sidebar_open:
            self.open_sb_btn.pack(side=tk.LEFT, padx=(0, 8))
        self.model_pill.pack(side=tk.LEFT)

        self.cwd_pill = PillButton(
            header,
            text=f"📁 {self.cwd.name or str(self.cwd)}",
            command=self._browse_cwd,
            font=(self.fonts["ui"], 8),
            bg_parent=THEME["bg"],
            fill=THEME["bg"],
            hover_fill=THEME["surface"],
            fg=THEME["muted"],
            outline="",
            radius=12,
            padx=10,
            height=28,
        )
        self.cwd_pill.pack(side=tk.LEFT, padx=(8, 0))

        self.apr_pill = PillButton(
            header,
            text="Auto Tools",
            command=self._toggle_approval_mode,
            font=(self.fonts["ui"], 8),
            bg_parent=THEME["bg"],
            fill=THEME["bg"],
            hover_fill=THEME["surface"],
            fg=THEME["muted"],
            outline="",
            radius=12,
            padx=10,
            height=28,
        )
        self.apr_pill.pack(side=tk.RIGHT)

        self.header_status = tk.Label(header, text="", bg=THEME["bg"], fg=THEME["muted"], font=(self.fonts["ui"], 8))
        self.header_status.pack(side=tk.RIGHT, padx=(0, 8))

        feed_outer = tk.Frame(self.main, bg=THEME["bg"])
        feed_outer.pack(fill=tk.BOTH, expand=True)

        self.feed_canvas = tk.Canvas(feed_outer, bg=THEME["bg"], highlightthickness=0, bd=0)
        self.feed_canvas.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)

        self.feed_inner = tk.Frame(self.feed_canvas, bg=THEME["bg"])
        self.feed_window = self.feed_canvas.create_window((0, 0), window=self.feed_inner, anchor="n")
        self.feed_inner.bind("<Configure>", lambda _e: self._sync_scroll_region())
        self.feed_canvas.bind("<Configure>", self._on_feed_resize)

        self.stream_column = tk.Frame(self.feed_inner, bg=THEME["bg"])
        self.stream_column.pack(fill=tk.BOTH, expand=True, padx=24, pady=(12, 24))

        # ---- Floating Rounded Composer ----
        dock = tk.Frame(self.main, bg=THEME["bg"], padx=24, pady=14)
        dock.pack(fill=tk.X, side=tk.BOTTOM)

        self.composer_canvas = tk.Canvas(dock, bg=THEME["bg"], height=106, highlightthickness=0, bd=0)
        self.composer_canvas.pack(fill=tk.X)
        self.composer_canvas.bind("<Configure>", self._redraw_composer_box)

        self.composer_inner = tk.Frame(self.composer_canvas, bg=THEME["surface"])
        self.composer_win = self.composer_canvas.create_window((0, 0), window=self.composer_inner, anchor="center")

        self.prompt_input = tk.Text(
            self.composer_inner,
            height=2,
            wrap=tk.WORD,
            bg=THEME["surface"],
            fg=THEME["muted"],
            insertbackground=THEME["fg"],
            font=(self.fonts["ui"], 10),
            bd=0,
            highlightthickness=0,
            padx=4,
            pady=4,
        )
        self.prompt_input.pack(fill=tk.X, pady=(4, 6))
        self.prompt_input.insert("1.0", "Ask HHR anything…")
        self.prompt_input.bind("<FocusIn>", self._on_prompt_focus_in)
        self.prompt_input.bind("<FocusOut>", self._on_prompt_focus_out)
        self.prompt_input.bind("<Return>", self._on_prompt_enter)

        comp_bar = tk.Frame(self.composer_inner, bg=THEME["surface"])
        comp_bar.pack(fill=tk.X)

        self.deepthink_pill = PillButton(
            comp_bar,
            text="◈  DeepThink · Hyper",
            command=self._cycle_thinking_level,
            font=(self.fonts["ui"], 8, "bold"),
            bg_parent=THEME["surface"],
            fill=THEME["surface_hover"],
            fg=THEME["fg_soft"],
            outline=THEME["border"],
            active=True,
            radius=13,
            padx=11,
            height=27,
        )
        self.deepthink_pill.pack(side=tk.LEFT, padx=(0, 8))

        self.mode_pill = PillButton(
            comp_bar,
            text="Build  ▾",
            command=self._open_mode_menu,
            font=(self.fonts["ui"], 8),
            bg_parent=THEME["surface"],
            fill=THEME["surface_hover"],
            hover_fill=THEME["sidebar_active"],
            fg=THEME["fg_soft"],
            outline=THEME["border"],
            radius=13,
            padx=10,
            height=27,
        )
        self.mode_pill.pack(side=tk.LEFT)

        self.send_pill = PillButton(
            comp_bar,
            text="↑",
            command=self._on_send_or_stop,
            font=(self.fonts["ui"], 11, "bold"),
            bg_parent=THEME["surface"],
            fill=THEME["accent"],
            hover_fill=THEME["accent_hover"],
            fg="#ffffff",
            outline="",
            radius=15,
            padx=11,
            height=30,
        )
        self.send_pill.pack(side=tk.RIGHT)

        self._render_empty_welcome()

    # ---- Layout & Scrolling ----

    def _on_feed_resize(self, event: tk.Event) -> None:
        col_w = min(780, max(440, event.width - 48))
        self.feed_canvas.itemconfigure(self.feed_window, width=col_w)
        self.feed_canvas.coords(self.feed_window, event.width / 2, 0)
        self._sync_scroll_region()

    def _sync_scroll_region(self) -> None:
        self.feed_canvas.configure(scrollregion=self.feed_canvas.bbox("all"))

    def _scroll_to_bottom(self) -> None:
        self._sync_scroll_region()
        self.feed_canvas.yview_moveto(1.0)

    def _scroll_feed(self, units: int) -> None:
        try:
            self.feed_canvas.yview_scroll(units, "units")
        except Exception:
            pass

    def _on_mousewheel(self, event: tk.Event) -> None:
        if getattr(event, "delta", 0):
            self._scroll_feed(-1 if event.delta > 0 else 1)

    def _redraw_composer_box(self, _event: tk.Event | None = None) -> None:
        c = self.composer_canvas
        cw = c.winfo_width()
        ch = c.winfo_height()
        if cw < 40:
            return
        pill_w = min(780, cw - 8)
        x1 = (cw - pill_w) / 2
        x2 = x1 + pill_w
        focused = self.root.focus_get() == self.prompt_input
        outline = THEME["border_focus"] if focused else THEME["border"]
        c.delete("bgbox")
        draw_rounded_box(c, x1, 2, x2, ch - 2, 18, fill=THEME["surface"], outline=outline, width=1.2, tag="bgbox")
        c.tag_lower("bgbox")
        c.coords(self.composer_win, cw / 2, ch / 2)
        c.itemconfigure(self.composer_win, width=max(200, pill_w - 28), height=max(64, ch - 18))

    # ---- Sessions ----

    def _toggle_sidebar(self) -> None:
        self.sidebar_open = not self.sidebar_open
        if self.sidebar_open:
            self.open_sb_btn.pack_forget()
            self.sidebar.pack(side=tk.LEFT, fill=tk.Y, before=self.main)
        else:
            self.sidebar.pack_forget()
            self.open_sb_btn.pack(side=tk.LEFT, padx=(0, 8), before=self.model_pill)

    def _render_sessions_list(self) -> None:
        for child in self.sessions_frame.winfo_children():
            child.destroy()
        for idx, sess in enumerate(self.sessions):
            is_active = idx == self.active_session_idx
            bg = THEME["sidebar_active"] if is_active else THEME["sidebar"]
            row = tk.Frame(self.sessions_frame, bg=bg, cursor="hand2", padx=10, pady=7)
            row.pack(fill=tk.X, pady=2)
            lbl = tk.Label(
                row,
                text=sess["title"][:28],
                bg=bg,
                fg=THEME["fg"] if is_active else THEME["fg_soft"],
                font=(self.fonts["ui"], 9, "bold" if is_active else "normal"),
                anchor="w",
                cursor="hand2",
            )
            lbl.pack(side=tk.LEFT, fill=tk.X, expand=True)
            for w in (row, lbl):
                w.bind("<Button-1>", lambda _e, i=idx: self._switch_session(i))

    def _create_new_chat(self) -> None:
        if self.is_running:
            return
        self.sessions.insert(0, self._new_session_obj("New chat"))
        self.active_session_idx = 0
        self._render_sessions_list()
        self._render_empty_welcome()
        self.bridge.send({"op": "clear_history"})

    def _switch_session(self, idx: int) -> None:
        if self.is_running or idx == self.active_session_idx:
            return
        self.active_session_idx = idx
        self._render_sessions_list()
        sess = self.sessions[idx]
        history_payload = []
        for child in self.stream_column.winfo_children():
            child.destroy()
        if not sess["turns"]:
            self._render_empty_welcome()
        else:
            for turn in sess["turns"]:
                if turn["role"] == "user":
                    self._add_user_bubble(turn["text"])
                    history_payload.append({"role": "user", "content": turn["text"]})
                elif turn["role"] == "assistant":
                    card = AssistantTurnCard(self.stream_column, self.fonts, self._sync_scroll_region)
                    card.pack(fill=tk.X, pady=(0, 18))
                    if turn.get("thinking"):
                        card.add_thinking(turn["thinking"])
                        card.think_card.mark_finished()
                        card.think_card.toggle()
                    card.finalize(turn["text"])
                    history_payload.append({"role": "assistant", "content": turn["text"]})
        self.bridge.send({"op": "set_history", "history": history_payload})
        self.root.after(20, self._scroll_to_bottom)

    # ---- Welcome & Messages ----

    def _render_empty_welcome(self) -> None:
        for child in self.stream_column.winfo_children():
            child.destroy()
        hero = tk.Frame(self.stream_column, bg=THEME["bg"], pady=44)
        hero.pack(fill=tk.X)

        tk.Label(hero, text="⟐", bg=THEME["bg"], fg=THEME["accent"], font=(self.fonts["ui"], 30, "bold")).pack(pady=(0, 8))
        tk.Label(hero, text="What can I help you build today?", bg=THEME["bg"], fg=THEME["fg"], font=(self.fonts["ui"], 18, "bold")).pack()
        tk.Label(
            hero,
            text="Hyper-Horizon Reasoning is active — thorough thinking before answering.",
            bg=THEME["bg"],
            fg=THEME["muted"],
            font=(self.fonts["ui"], 9),
        ).pack(pady=(6, 26))

        starters = [
            ("Explain architecture", "Give me a clear walkthrough of how this project's main modules fit together."),
            ("Find bugs & edge cases", "Inspect the codebase for subtle race conditions, bugs, or missing edge-case guards."),
            ("Add unit test coverage", "Identify untested modules here and write clean, standalone regression tests."),
            ("Refactor & simplify", "Spot duplicated or tangled logic in this workspace and propose a minimal refactor."),
        ]
        grid = tk.Frame(hero, bg=THEME["bg"])
        grid.pack(fill=tk.X, padx=36)
        grid.columnconfigure(0, weight=1)
        grid.columnconfigure(1, weight=1)

        for idx, (title, prompt) in enumerate(starters):
            r, c = divmod(idx, 2)
            card = tk.Frame(grid, bg=THEME["surface"], highlightbackground=THEME["border"], highlightthickness=1, padx=14, pady=12, cursor="hand2")
            card.grid(row=r, column=c, sticky="nsew", padx=6, pady=6)
            t_lbl = tk.Label(card, text=title, bg=THEME["surface"], fg=THEME["fg"], font=(self.fonts["ui"], 9, "bold"), anchor="w", cursor="hand2")
            t_lbl.pack(fill=tk.X)
            s_lbl = tk.Label(card, text=prompt[:68] + "…", bg=THEME["surface"], fg=THEME["muted"], font=(self.fonts["ui"], 8), anchor="w", wraplength=270, justify=tk.LEFT, cursor="hand2")
            s_lbl.pack(fill=tk.X, pady=(4, 0))
            for w in (card, t_lbl, s_lbl):
                w.bind("<Button-1>", lambda _e, p=prompt: self._submit_direct_prompt(p))

    def _add_user_bubble(self, text: str) -> None:
        row = tk.Frame(self.stream_column, bg=THEME["bg"])
        row.pack(fill=tk.X, pady=(6, 14))
        bubble = tk.Frame(row, bg=THEME["user_bubble"], highlightbackground=THEME["border"], highlightthickness=1, padx=14, pady=10)
        bubble.pack(side=tk.RIGHT, anchor="e")
        tk.Label(
            bubble,
            text=text,
            bg=THEME["user_bubble"],
            fg=THEME["fg"],
            font=(self.fonts["ui"], 10),
            wraplength=540,
            justify=tk.LEFT,
        ).pack()

    # ---- Controls ----

    def _open_model_menu(self) -> None:
        menu = tk.Menu(self.root, tearoff=0, bg=THEME["surface"], fg=THEME["fg"], activebackground=THEME["accent"], activeforeground="#ffffff", bd=0)
        for m in (self.state.get("models") or ["kilo-auto/free"]):
            menu.add_command(label=m, command=lambda chosen=m: self._set_model(chosen))
        menu.tk_popup(self.model_pill.winfo_rootx(), self.model_pill.winfo_rooty() + self.model_pill.winfo_height() + 4)

    def _open_mode_menu(self) -> None:
        menu = tk.Menu(self.root, tearoff=0, bg=THEME["surface"], fg=THEME["fg"], activebackground=THEME["accent"], activeforeground="#ffffff", bd=0)
        for m in ["build", "plan", "review", "architect"]:
            menu.add_command(label=m.capitalize(), command=lambda chosen=m: self._set_mode(chosen))
        menu.tk_popup(self.mode_pill.winfo_rootx(), self.mode_pill.winfo_rooty() - 95)

    def _set_model(self, model: str) -> None:
        self.state["model"] = model
        self.model_pill.set_text(f"{model}  ▾")
        self.bridge.send({"op": "set_config", "model": model}, lambda r: self._apply_state(r.get("state", {})))

    def _set_mode(self, mode: str) -> None:
        self.state["mode"] = mode
        self.mode_pill.set_text(f"{mode.capitalize()}  ▾")
        self.bridge.send({"op": "set_config", "mode": mode}, lambda r: self._apply_state(r.get("state", {})))

    def _cycle_thinking_level(self) -> None:
        order = ["hyper", "deep", "balanced", "fast"]
        cur = self.state.get("thinkingLevel", "hyper")
        nxt = order[(order.index(cur) + 1) % len(order)] if cur in order else "hyper"
        self.state["thinkingLevel"] = nxt
        self._update_deepthink_pill(nxt)
        self.bridge.send({"op": "set_config", "thinkingLevel": nxt}, lambda r: self._apply_state(r.get("state", {})))

    def _update_deepthink_pill(self, level: str) -> None:
        labels = {
            "hyper": "◈  DeepThink · Hyper",
            "deep": "◈  DeepThink · Deep",
            "balanced": "◈  Balanced",
            "fast": "◇  Fast",
        }
        self.deepthink_pill.set_text(labels.get(level, f"◈  {level}"))
        self.deepthink_pill.set_active(level in ("hyper", "deep"))

    def _toggle_approval_mode(self) -> None:
        cur = self.state.get("approvalMode", "auto")
        nxt = "ask" if cur == "auto" else "auto"
        self.state["approvalMode"] = nxt
        self.apr_pill.set_text("Ask Tools" if nxt == "ask" else "Auto Tools")
        self.bridge.send({"op": "set_config", "approvalMode": nxt}, lambda r: self._apply_state(r.get("state", {})))

    def _browse_cwd(self) -> None:
        chosen = filedialog.askdirectory(initialdir=self.state.get("cwd") or str(self.cwd))
        if chosen:
            self.cwd = Path(chosen)
            self.bridge.send({"op": "set_config", "cwd": str(self.cwd)}, lambda r: self._apply_state(r.get("state", {})))

    def _on_prompt_focus_in(self, _e=None) -> None:
        if self.placeholder_active:
            self.prompt_input.delete("1.0", tk.END)
            self.prompt_input.configure(fg=THEME["fg"])
            self.placeholder_active = False
        self._redraw_composer_box()

    def _on_prompt_focus_out(self, _e=None) -> None:
        if not self.prompt_input.get("1.0", tk.END).strip():
            self.prompt_input.insert("1.0", "Ask HHR anything…")
            self.prompt_input.configure(fg=THEME["muted"])
            self.placeholder_active = True
        self._redraw_composer_box()

    def _on_prompt_enter(self, event: tk.Event) -> str | None:
        if event.state & 0x1:
            return None
        self._on_send_or_stop()
        return "break"

    def _on_send_or_stop(self) -> None:
        if self.is_running:
            self.bridge.send({"op": "cancel"})
            return
        if self.placeholder_active:
            return
        text = self.prompt_input.get("1.0", tk.END).strip()
        if not text:
            return
        self.prompt_input.delete("1.0", tk.END)
        self._submit_direct_prompt(text)

    def _submit_direct_prompt(self, text: str) -> None:
        if self.is_running or not text:
            return
        sess = self.sessions[self.active_session_idx]
        if not sess["turns"]:
            for child in self.stream_column.winfo_children():
                child.destroy()
            sess["title"] = text.splitlines()[0][:28]
            self._render_sessions_list()

        sess["turns"].append({"role": "user", "text": text})
        self._add_user_bubble(text)

        self.active_assistant_card = AssistantTurnCard(self.stream_column, self.fonts, self._sync_scroll_region)
        self.active_assistant_card.pack(fill=tk.X, pady=(0, 18))
        self.current_turn_thinking = ""
        self._set_running(True)
        self._scroll_to_bottom()
        self.bridge.send({"op": "prompt", "question": text})

    def _set_running(self, running: bool) -> None:
        self.is_running = running
        if running:
            self.send_pill.set_text("■")
            self.send_pill.set_colors(fill=THEME["bad"], outline="")
        else:
            self.send_pill.set_text("↑")
            self.send_pill.set_colors(fill=THEME["accent"], outline="")

    # ---- Queue Polling ----

    def _poll_queue(self) -> None:
        for msg in self.bridge.drain():
            self._handle_msg(msg)
        if self.root.winfo_exists():
            self.root.after(35, self._poll_queue)

    def _handle_msg(self, msg: dict) -> None:
        mtype = msg.get("type")
        req_id = msg.get("id")

        if mtype == "ready":
            self._apply_state(msg.get("state", {}))
            if self.override_model or self.override_thinking:
                self.bridge.send({
                    "op": "set_config",
                    **({"model": self.override_model} if self.override_model else {}),
                    **({"thinkingLevel": self.override_thinking} if self.override_thinking else {}),
                }, lambda r: self._apply_state(r.get("state", {})))
            return

        cb = self.bridge.pop_callback(req_id)
        if cb is not None:
            cb(msg)
            return

        card = self.active_assistant_card
        if mtype == "turn_chunk" and card is not None:
            card.append_chunk(msg.get("delta", ""))
            self._scroll_to_bottom()
            return

        if mtype == "turn_event" and card is not None:
            ev = msg.get("event") or {}
            phase = ev.get("phase")
            if phase == "thinking":
                delta = ev.get("delta", "")
                self.current_turn_thinking += delta
                card.add_thinking(delta)
                self._scroll_to_bottom()
            elif phase == "horizon":
                card.set_horizon(ev.get("level", "hyper"), int(ev.get("horizons", 6)))
            elif phase in ("tool-stream", "tool_stream"):
                card.update_write_stream(
                    str(ev.get("toolCallId") or ""),
                    str(ev.get("toolName") or "write_file"),
                    str(ev.get("path") or ""),
                    str(ev.get("text") or ""),
                    int(ev.get("totalLines") or 0),
                    bool(ev.get("done")),
                )
                self._scroll_to_bottom()
            elif phase == "tool" and ev.get("action") in (None, "done", "result"):
                label = ev.get("summary") or ev.get("name") or "tool"
                card.add_tool_chip(f"{ev.get('name', 'tool')}: {label}", ok=ev.get("ok", True) is not False)
                self._scroll_to_bottom()
            return

        if mtype == "approval_request":
            tool_name = msg.get("tool") or "tool"
            detail = msg.get("command") or json.dumps(msg.get("args") or {})[:240]
            allow = messagebox.askyesno("Confirm Tool Action", f"Allow `{tool_name}`?\n\n{detail}")
            self.bridge.send({"op": "approve", "requestId": msg.get("requestId"), "allow": bool(allow)})
            return

        if mtype == "turn_done":
            self._set_running(False)
            answer = msg.get("answer") or ""
            if card is not None:
                if msg.get("canceled") and not answer:
                    answer = "_Generation stopped._"
                card.finalize(answer)
                self.sessions[self.active_session_idx]["turns"].append({
                    "role": "assistant",
                    "text": answer,
                    "thinking": self.current_turn_thinking,
                })
            self.active_assistant_card = None
            self._apply_state(msg.get("state", {}))
            self._scroll_to_bottom()
            return

        if mtype == "turn_error":
            self._set_running(False)
            if card is not None:
                card.finalize(f"**Error:** {msg.get('error') or 'Unknown error'}")
            self.active_assistant_card = None
            self._apply_state(msg.get("state", {}))
            self._scroll_to_bottom()

    def _apply_state(self, state: dict) -> None:
        if not state:
            return
        self.state.update(state)
        self.model_pill.set_text(f"{state.get('model', 'model')}  ▾")
        self.mode_pill.set_text(f"{str(state.get('mode', 'build')).capitalize()}  ▾")
        self._update_deepthink_pill(state.get("thinkingLevel", "hyper"))
        cwd_name = Path(state.get("cwd", str(self.cwd))).name or str(self.cwd)
        self.cwd_pill.set_text(f"📁 {cwd_name}")
        git = state.get("git") or {}
        git_txt = f"{git.get('branch', '')}" if git.get("isRepo") else ""
        rss = state.get("memoryRssMb", 0)
        self.header_status.configure(text=f"{git_txt}  ·  {rss} MB" if git_txt else f"{rss} MB")
        self.sb_meta_lbl.configure(text=f"v{state.get('version', '3.5.2')} · {state.get('thinkingLevel', 'hyper')} · {rss}MB RAM")

    def _on_close(self) -> None:
        self.bridge.stop()
        self.root.destroy()
