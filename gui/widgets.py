"""Conversation UI widgets: collapsible Thinking card, code blocks, and Markdown turns."""

from __future__ import annotations

import re
import time
import tkinter as tk

from .theme import THEME


class ThinkingAccordion(tk.Frame):
    """DeepSeek-R1 / Claude collapsible Hyper-Horizon reasoning card."""

    def __init__(self, parent: tk.Misc, fonts: dict[str, str], on_layout_change) -> None:
        super().__init__(parent, bg=THEME["think_bg"], highlightbackground=THEME["think_border"], highlightthickness=1)
        self.fonts = fonts
        self.on_layout_change = on_layout_change
        self.expanded = True
        self.start_ts = time.time()
        self.finished = False
        self.char_count = 0

        stripe = tk.Frame(self, bg=THEME["think_accent"], width=3)
        stripe.pack(side=tk.LEFT, fill=tk.Y)

        inner = tk.Frame(self, bg=THEME["think_bg"], padx=10, pady=8)
        inner.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)

        hdr = tk.Frame(inner, bg=THEME["think_bg"], cursor="hand2")
        hdr.pack(fill=tk.X)
        self.title_lbl = tk.Label(
            hdr,
            text="◈  Thinking deeply (Hyper-Horizon)…",
            bg=THEME["think_bg"],
            fg=THEME["deepthink_fg"],
            font=(fonts["ui"], 9, "bold"),
            cursor="hand2",
        )
        self.title_lbl.pack(side=tk.LEFT)
        self.chev_lbl = tk.Label(
            hdr,
            text="▾ Hide",
            bg=THEME["think_bg"],
            fg=THEME["muted"],
            font=(fonts["ui"], 8),
            cursor="hand2",
        )
        self.chev_lbl.pack(side=tk.RIGHT)

        for w in (hdr, self.title_lbl, self.chev_lbl):
            w.bind("<Button-1>", lambda _e: self.toggle())

        self.body = tk.Text(
            inner,
            wrap=tk.WORD,
            bg=THEME["think_bg"],
            fg=THEME["think_fg"],
            font=(fonts["mono"], 9),
            bd=0,
            highlightthickness=0,
            height=1,
            padx=0,
            pady=4,
            state=tk.DISABLED,
        )
        self.body.pack(fill=tk.X, pady=(4, 0))

    def append_delta(self, delta: str) -> None:
        if not delta:
            return
        self.char_count += len(delta)
        self.body.configure(state=tk.NORMAL)
        self.body.insert(tk.END, delta)
        self._fit_height()
        self.body.configure(state=tk.DISABLED)

    def set_horizon_meta(self, level: str, horizons: int) -> None:
        if not self.finished:
            self.title_lbl.configure(text=f"◈  Thinking ({level} · {horizons} horizons)…")

    def mark_finished(self) -> None:
        if self.finished:
            return
        self.finished = True
        secs = max(0.1, time.time() - self.start_ts)
        self.title_lbl.configure(text=f"◈  Thought for {secs:.1f}s ({self.char_count} chars)")

    def _fit_height(self) -> None:
        self.body.update_idletasks()
        try:
            disp_lines = int(self.body.count("1.0", "end-1c", "displaylines")[0])
        except Exception:
            disp_lines = max(1, int(self.body.index("end-1c").split(".")[0]))
        self.body.configure(height=min(16, max(1, disp_lines)))
        if callable(self.on_layout_change):
            self.on_layout_change()

    def toggle(self) -> None:
        self.expanded = not self.expanded
        if self.expanded:
            self.body.pack(fill=tk.X, pady=(4, 0))
            self.chev_lbl.configure(text="▾ Hide")
        else:
            self.body.pack_forget()
            self.chev_lbl.configure(text="▸ Show")
        if callable(self.on_layout_change):
            self.on_layout_change()


class CodeBlockCard(tk.Frame):
    """Dark code block with language/line badge, horizontal scroll for wide lines, and Copy button."""

    def __init__(self, parent: tk.Misc, lang: str, code: str, fonts: dict[str, str]) -> None:
        super().__init__(parent, bg=THEME["code_bg"], highlightbackground=THEME["border"], highlightthickness=1)
        self.code = code
        lines = code.splitlines() or [""]
        max_line_len = max((len(l) for l in lines), default=0)

        hdr = tk.Frame(self, bg=THEME["code_hdr"], padx=10, pady=4)
        hdr.pack(fill=tk.X)
        meta = f"{lang or 'code'} · {len(lines)} line{'s' if len(lines) != 1 else ''}"
        tk.Label(hdr, text=meta, bg=THEME["code_hdr"], fg=THEME["muted"], font=(fonts["mono"], 8, "bold")).pack(side=tk.LEFT)

        self.copy_btn = tk.Label(hdr, text="Copy", bg=THEME["code_hdr"], fg=THEME["fg_soft"], font=(fonts["ui"], 8), cursor="hand2", padx=6)
        self.copy_btn.pack(side=tk.RIGHT)
        self.copy_btn.bind("<Button-1>", self._copy)

        text_w = tk.Text(
            self,
            wrap=tk.NONE,
            bg=THEME["code_bg"],
            fg="#d8dee9",
            font=(fonts["mono"], 9),
            bd=0,
            highlightthickness=0,
            height=min(24, len(lines)),
            padx=10,
            pady=8,
        )
        text_w.insert("1.0", code)
        text_w.configure(state=tk.DISABLED)
        text_w.pack(fill=tk.X)

        if max_line_len > 64:
            xbar = tk.Scrollbar(
                self,
                orient=tk.HORIZONTAL,
                command=text_w.xview,
                bg=THEME["code_hdr"],
                troughcolor=THEME["code_bg"],
                activebackground=THEME["accent"],
                bd=0,
                highlightthickness=0,
                width=8,
            )
            text_w.configure(xscrollcommand=xbar.set)
            xbar.pack(fill=tk.X)

    def _copy(self, _e=None) -> None:
        try:
            self.clipboard_clear()
            self.clipboard_append(self.code)
            self.copy_btn.configure(text="✓ Copied", fg=THEME["ok"])
            self.after(1400, lambda: self.copy_btn.winfo_exists() and self.copy_btn.configure(text="Copy", fg=THEME["fg_soft"]))
        except Exception:
            pass


class LiveWriteCard(tk.Frame):
    """Green-accented live streaming write_file/edit_file card that auto-scrolls 12 lines and collapses to last 5 lines when done."""

    def __init__(self, parent: tk.Misc, tool_name: str, file_path: str, fonts: dict[str, str], on_layout_change) -> None:
        super().__init__(parent, bg="#0c1d17", highlightbackground="#10b981", highlightthickness=1)
        self.fonts = fonts
        self.on_layout_change = on_layout_change
        self.tool_name = tool_name
        self.file_path = file_path
        self.full_text = ""
        self.done = False
        self.expanded = True

        stripe = tk.Frame(self, bg="#10b981", width=3)
        stripe.pack(side=tk.LEFT, fill=tk.Y)

        inner = tk.Frame(self, bg="#0c1d17", padx=10, pady=6)
        inner.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)

        hdr = tk.Frame(inner, bg="#0c1d17", cursor="hand2")
        hdr.pack(fill=tk.X)
        action = "Write" if tool_name == "write_file" else "Edit"
        self.title_lbl = tk.Label(
            hdr,
            text=f"●  {action}({file_path or '…'}) · writing live…",
            bg="#0c1d17",
            fg="#34d399",
            font=(fonts["mono"], 9, "bold"),
            cursor="hand2",
        )
        self.title_lbl.pack(side=tk.LEFT)
        self.hint_lbl = tk.Label(
            hdr,
            text="0 lines",
            bg="#0c1d17",
            fg="#6ee7b7",
            font=(fonts["ui"], 8),
            cursor="hand2",
        )
        self.hint_lbl.pack(side=tk.RIGHT)
        for w in (hdr, self.title_lbl, self.hint_lbl):
            w.bind("<Button-1>", lambda _e: self.toggle())

        self.body = tk.Text(
            inner,
            wrap=tk.NONE,
            bg="#081510",
            fg="#a7f3d0",
            font=(fonts["mono"], 9),
            bd=0,
            highlightthickness=0,
            height=1,
            padx=6,
            pady=4,
            state=tk.DISABLED,
        )
        self.body.pack(fill=tk.X, pady=(4, 0))

    def update_stream(self, file_path: str, text: str, total_lines: int, done: bool) -> None:
        if file_path:
            self.file_path = file_path
        self.full_text = text or ""
        lines = self.full_text.splitlines()
        nlines = max(total_lines, len(lines))
        action = "Write" if self.tool_name == "write_file" else "Edit"
        if not done:
            self.done = False
            self.expanded = True
            self.title_lbl.configure(text=f"●  {action}({self.file_path or '…'}) · writing live…")
            self.hint_lbl.configure(text=f"{nlines} lines")
            self._render_body(lines, max_rows=12, scroll_end=True)
        else:
            self.done = True
            self.expanded = False
            self.title_lbl.configure(text=f"✓  {action}({self.file_path or '…'}) · {nlines} lines")
            earlier = max(0, len(lines) - 5)
            self.hint_lbl.configure(text=f"… +{earlier} earlier lines (click to expand)" if earlier > 0 else "click to collapse")
            self._render_body(lines[-5:] if earlier > 0 else lines, max_rows=5, scroll_end=False)
        if callable(self.on_layout_change):
            self.on_layout_change()

    def _render_body(self, lines: list[str], max_rows: int, scroll_end: bool) -> None:
        self.body.configure(state=tk.NORMAL)
        self.body.delete("1.0", tk.END)
        if lines:
            self.body.insert("1.0", "\n".join(lines))
        self.body.configure(height=min(max_rows, max(1, len(lines))))
        if scroll_end:
            self.body.see(tk.END)
        self.body.configure(state=tk.DISABLED)

    def toggle(self) -> None:
        if not self.done:
            return
        lines = self.full_text.splitlines()
        self.expanded = not self.expanded
        if self.expanded:
            self.hint_lbl.configure(text=f"{len(lines)} lines (click to collapse)")
            self._render_body(lines, max_rows=min(24, max(5, len(lines))), scroll_end=False)
        else:
            earlier = max(0, len(lines) - 5)
            self.hint_lbl.configure(text=f"… +{earlier} earlier lines (click to expand)" if earlier > 0 else "click to expand")
            self._render_body(lines[-5:] if earlier > 0 else lines, max_rows=5, scroll_end=False)
        if callable(self.on_layout_change):
            self.on_layout_change()


class AssistantTurnCard(tk.Frame):
    """Assistant response card with streaming prose, Thinking accordion, tool chips, and code blocks."""

    def __init__(self, parent: tk.Misc, fonts: dict[str, str], on_layout_change) -> None:
        super().__init__(parent, bg=THEME["bg"])
        self.fonts = fonts
        self.on_layout_change = on_layout_change
        self.raw_text = ""
        self.think_card: ThinkingAccordion | None = None
        self.tools_row: tk.Frame | None = None
        self.write_cards: dict[str, LiveWriteCard] = {}

        hdr = tk.Frame(self, bg=THEME["bg"])
        hdr.pack(fill=tk.X, pady=(0, 6))
        badge = tk.Label(hdr, text="⟐", bg=THEME["deepthink_bg"], fg=THEME["deepthink_fg"], font=(fonts["ui"], 9, "bold"), width=3)
        badge.pack(side=tk.LEFT, padx=(0, 8))
        tk.Label(hdr, text="HHR", bg=THEME["bg"], fg=THEME["fg"], font=(fonts["ui"], 10, "bold")).pack(side=tk.LEFT)

        self.content_holder = tk.Frame(self, bg=THEME["bg"])
        self.content_holder.pack(fill=tk.X, padx=(30, 0))

        self.stream_text = self._make_prose_widget(self.content_holder)
        self.stream_text.pack(fill=tk.X)

    def _make_prose_widget(self, parent: tk.Misc) -> tk.Text:
        w = tk.Text(
            parent,
            wrap=tk.WORD,
            bg=THEME["bg"],
            fg=THEME["fg_soft"],
            font=(self.fonts["ui"], 10),
            bd=0,
            highlightthickness=0,
            height=1,
            spacing1=2,
            spacing2=2,
            spacing3=4,
            padx=0,
            pady=2,
            state=tk.DISABLED,
        )
        w.tag_configure("h", foreground=THEME["fg"], font=(self.fonts["ui"], 11, "bold"), spacing1=8, spacing3=4)
        w.tag_configure("h1", foreground=THEME["fg"], font=(self.fonts["ui"], 13, "bold"), spacing1=10, spacing3=4)
        w.tag_configure("h2", foreground=THEME["fg"], font=(self.fonts["ui"], 11, "bold"), spacing1=8, spacing3=4)
        w.tag_configure("bold", foreground=THEME["fg"], font=(self.fonts["ui"], 10, "bold"))
        w.tag_configure("italic", foreground=THEME["fg_soft"], font=(self.fonts["ui"], 10, "italic"))
        w.tag_configure("strike", foreground=THEME["muted"], overstrike=1)
        w.tag_configure("link", foreground="#60a5fa", underline=1)
        w.tag_configure("code", foreground="#93c5fd", background="#1c2030", font=(self.fonts["mono"], 9))
        w.tag_configure("quote", foreground="#94a3b8", lmargin1=14, lmargin2=14)
        w.tag_configure("callout_note", foreground="#60a5fa", font=(self.fonts["ui"], 10, "bold"))
        w.tag_configure("callout_tip", foreground="#4ade80", font=(self.fonts["ui"], 10, "bold"))
        w.tag_configure("callout_warn", foreground="#fbbf24", font=(self.fonts["ui"], 10, "bold"))
        w.tag_configure("callout_bad", foreground="#f87171", font=(self.fonts["ui"], 10, "bold"))
        w.tag_configure("check_done", foreground="#4ade80", font=(self.fonts["mono"], 9, "bold"), lmargin1=8, lmargin2=20)
        w.tag_configure("check_todo", foreground=THEME["muted"], font=(self.fonts["mono"], 9), lmargin1=8, lmargin2=20)
        w.tag_configure("bullet", foreground=THEME["fg_soft"], lmargin1=8, lmargin2=20)
        w.tag_configure("hr", foreground=THEME["border"])
        return w

    def _ensure_think_card(self) -> ThinkingAccordion:
        if self.think_card is None:
            self.think_card = ThinkingAccordion(self.content_holder, self.fonts, self.on_layout_change)
            self.think_card.pack(fill=tk.X, pady=(0, 8), before=self.stream_text)
        return self.think_card

    def add_thinking(self, delta: str) -> None:
        self._ensure_think_card().append_delta(delta)

    def set_horizon(self, level: str, horizons: int) -> None:
        self._ensure_think_card().set_horizon_meta(level, horizons)

    def add_tool_chip(self, label: str, ok: bool = True) -> None:
        if self.tools_row is None:
            self.tools_row = tk.Frame(self.content_holder, bg=THEME["bg"])
            self.tools_row.pack(fill=tk.X, pady=(0, 6), before=self.stream_text)
        chip = tk.Label(
            self.tools_row,
            text=f"{'✓' if ok else '•'} {label[:44]}",
            bg=THEME["surface"],
            fg=THEME["ok"] if ok else THEME["warn"],
            font=(self.fonts["mono"], 8),
            padx=8,
            pady=3,
        )
        chip.pack(side=tk.LEFT, padx=(0, 6), pady=2)
        if callable(self.on_layout_change):
            self.on_layout_change()

    def update_write_stream(self, tool_id: str, tool_name: str, file_path: str, text: str, total_lines: int, done: bool) -> None:
        if self.think_card and not self.think_card.finished:
            self.think_card.mark_finished()
        key = tool_id or f"{tool_name}:{file_path}"
        wc = self.write_cards.get(key)
        if wc is None:
            wc = LiveWriteCard(self.content_holder, tool_name, file_path, self.fonts, self.on_layout_change)
            wc.pack(fill=tk.X, pady=(0, 6), before=self.stream_text)
            self.write_cards[key] = wc
        wc.update_stream(file_path, text, total_lines, done)

    def append_chunk(self, delta: str) -> None:
        if not delta:
            return
        if self.think_card and not self.think_card.finished:
            self.think_card.mark_finished()
        self.raw_text += delta
        self.stream_text.configure(state=tk.NORMAL)
        self.stream_text.insert(tk.END, delta)
        self._fit_prose(self.stream_text)
        self.stream_text.configure(state=tk.DISABLED)

    def finalize(self, full_text: str) -> None:
        if self.think_card and not self.think_card.finished:
            self.think_card.mark_finished()
        text = full_text if full_text else self.raw_text
        self.raw_text = text
        if not text:
            return

        self.stream_text.pack_forget()
        parts = re.split(r"```([A-Za-z0-9_+-]*)\n([\s\S]*?)```", text)
        i = 0
        while i < len(parts):
            prose = parts[i].strip() if i == 0 or i == len(parts) - 1 else parts[i].strip("\n")
            if prose:
                tw = self._make_prose_widget(self.content_holder)
                self._insert_formatted_prose(tw, prose)
                self._fit_prose(tw)
                tw.configure(state=tk.DISABLED)
                tw.pack(fill=tk.X, pady=(0, 4))
            if i + 2 < len(parts):
                CodeBlockCard(self.content_holder, parts[i + 1].strip(), parts[i + 2].rstrip("\n"), self.fonts).pack(fill=tk.X, pady=(4, 8))
            i += 3
        if callable(self.on_layout_change):
            self.on_layout_change()

    _INLINE_RE = re.compile(r"(\*\*[^*\n]+\*\*|`[^`\n]+`|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\(https?://[^\s)]+\))")

    def _insert_inline_prose(self, tw: tk.Text, text: str, base_tag: str | None = None) -> None:
        base_tags = (base_tag,) if base_tag else ()
        for tok in self._INLINE_RE.split(text):
            if not tok:
                continue
            if tok.startswith("**") and tok.endswith("**") and len(tok) > 4:
                tw.insert(tk.END, tok[2:-2], ("bold",) + base_tags)
            elif tok.startswith("`") and tok.endswith("`") and len(tok) > 2:
                tw.insert(tk.END, f" {tok[1:-1]} ", ("code",) + base_tags)
            elif tok.startswith("~~") and tok.endswith("~~") and len(tok) > 4:
                tw.insert(tk.END, tok[2:-2], ("strike",) + base_tags)
            elif tok.startswith("*") and tok.endswith("*") and len(tok) > 2:
                tw.insert(tk.END, tok[1:-1], ("italic",) + base_tags)
            elif tok.startswith("[") and tok.endswith(")"):
                m = re.match(r"^\[([^\]\n]+)\]\((https?://[^\s)]+)\)$", tok)
                if m:
                    tw.insert(tk.END, m.group(1), ("link",) + base_tags)
                    tw.insert(tk.END, f" ({m.group(2)})", base_tags)
                else:
                    tw.insert(tk.END, tok, base_tags)
            else:
                tw.insert(tk.END, tok, base_tags)

    def _insert_formatted_prose(self, tw: tk.Text, prose: str) -> None:
        tw.configure(state=tk.NORMAL)
        callout_map = {
            "NOTE": ("ℹ NOTE", "callout_note"),
            "TIP": ("✦ TIP", "callout_tip"),
            "IMPORTANT": ("◆ IMPORTANT", "callout_note"),
            "WARNING": ("▲ WARNING", "callout_warn"),
            "CAUTION": ("✖ CAUTION", "callout_bad"),
        }
        for lidx, line in enumerate(prose.splitlines()):
            if lidx > 0:
                tw.insert(tk.END, "\n")
            if re.match(r"^\s*(?:-{3,}|\*{3,}|_{3,})\s*$", line):
                tw.insert(tk.END, "─" * 32, "hr")
                continue
            hm = re.match(r"^(#{1,6})\s+(.*)$", line)
            if hm:
                lvl = len(hm.group(1))
                tag = "h1" if lvl == 1 else "h2" if lvl == 2 else "h"
                self._insert_inline_prose(tw, hm.group(2), tag)
                continue
            cm = re.match(r"^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$", line, re.I)
            if cm:
                label, ctag = callout_map[cm.group(1).upper()]
                tw.insert(tk.END, f"▎ {label}", ctag)
                if cm.group(2).strip():
                    tw.insert(tk.END, " · ", "quote")
                    self._insert_inline_prose(tw, cm.group(2).strip(), "quote")
                continue
            qm = re.match(r"^\s*>\s?(.*)$", line)
            if qm:
                tw.insert(tk.END, "▎ ", "quote")
                self._insert_inline_prose(tw, qm.group(1), "quote")
                continue
            tm = re.match(r"^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$", line)
            if tm:
                done = tm.group(2).lower() == "x"
                tw.insert(tk.END, f"{tm.group(1)}{'✓' if done else '○'} ", "check_done" if done else "check_todo")
                self._insert_inline_prose(tw, tm.group(3), "strike" if done else "bullet")
                continue
            bm = re.match(r"^(\s*)[-*]\s+(.*)$", line)
            if bm:
                tw.insert(tk.END, f"{bm.group(1)}• ", "bullet")
                self._insert_inline_prose(tw, bm.group(2), "bullet")
                continue
            self._insert_inline_prose(tw, line)

    def _fit_prose(self, tw: tk.Text) -> None:
        tw.update_idletasks()
        try:
            disp = int(tw.count("1.0", "end-1c", "displaylines")[0])
        except Exception:
            disp = max(1, int(tw.index("end-1c").split(".")[0]))
        tw.configure(height=max(1, disp))
        if callable(self.on_layout_change):
            self.on_layout_change()
