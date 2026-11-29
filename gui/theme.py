"""Obsidian DeepSeek / Claude / z.ai dark theme, fonts, and rounded Canvas primitives."""

from __future__ import annotations

import tkinter as tk
import tkinter.font as tkfont

THEME = {
    "bg": "#111218",
    "sidebar": "#171820",
    "sidebar_hover": "#20222d",
    "sidebar_active": "#252837",
    "surface": "#1c1e28",
    "surface_hover": "#252836",
    "border": "#2d3142",
    "border_focus": "#6384ff",
    "user_bubble": "#232634",
    "think_bg": "#151724",
    "think_border": "#2d2f48",
    "think_accent": "#8b7cff",
    "think_fg": "#9aa2c2",
    "code_bg": "#0b0c10",
    "code_hdr": "#151720",
    "fg": "#eef1f8",
    "fg_soft": "#cdd3e2",
    "muted": "#7a8299",
    "accent": "#5b7cff",
    "accent_hover": "#7490ff",
    "deepthink_bg": "#1f2745",
    "deepthink_border": "#4861c7",
    "deepthink_fg": "#9ab3ff",
    "ok": "#4ade80",
    "warn": "#fbbf24",
    "bad": "#f87171",
}


def pick_fonts(root: tk.Tk) -> dict[str, str]:
    try:
        available = set(tkfont.families(root))
    except Exception:
        available = set()
    ui_candidates = ["Inter", "Cantarell", "Noto Sans", "Segoe UI", "DejaVu Sans", "Liberation Sans"]
    mono_candidates = ["JetBrains Mono", "Fira Code", "Cascadia Mono", "Liberation Mono", "DejaVu Sans Mono"]
    ui = next((f for f in ui_candidates if f in available), "TkDefaultFont")
    mono = next((f for f in mono_candidates if f in available), "TkFixedFont")
    return {"ui": ui, "mono": mono}


def draw_rounded_box(
    canvas: tk.Canvas,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    radius: float,
    fill: str,
    outline: str = "",
    width: float = 1,
    tag: str = "",
) -> None:
    """Draw a crisp rounded rectangle with optional 1px outline onto a Tk Canvas."""
    w = max(2.0, x2 - x1)
    h = max(2.0, y2 - y1)
    r = max(1.0, min(float(radius), w / 2.0 - 0.5, h / 2.0 - 0.5))
    d = 2.0 * r
    tags = (tag,) if tag else ()

    if fill:
        canvas.create_rectangle(x1 + r, y1, x2 - r, y2, fill=fill, outline="", tags=tags)
        canvas.create_rectangle(x1, y1 + r, x2, y2 - r, fill=fill, outline="", tags=tags)
        canvas.create_arc(x1, y1, x1 + d, y1 + d, start=90, extent=90, style=tk.PIESLICE, fill=fill, outline="", tags=tags)
        canvas.create_arc(x2 - d, y1, x2, y1 + d, start=0, extent=90, style=tk.PIESLICE, fill=fill, outline="", tags=tags)
        canvas.create_arc(x2 - d, y2 - d, x2, y2, start=270, extent=90, style=tk.PIESLICE, fill=fill, outline="", tags=tags)
        canvas.create_arc(x1, y2 - d, x1 + d, y2, start=180, extent=90, style=tk.PIESLICE, fill=fill, outline="", tags=tags)

    if outline:
        canvas.create_line(x1 + r, y1, x2 - r, y1, fill=outline, width=width, tags=tags)
        canvas.create_line(x2, y1 + r, x2, y2 - r, fill=outline, width=width, tags=tags)
        canvas.create_line(x1 + r, y2, x2 - r, y2, fill=outline, width=width, tags=tags)
        canvas.create_line(x1, y1 + r, x1, y2 - r, fill=outline, width=width, tags=tags)
        canvas.create_arc(x1, y1, x1 + d, y1 + d, start=90, extent=90, style=tk.ARC, outline=outline, width=width, tags=tags)
        canvas.create_arc(x2 - d, y1, x2, y1 + d, start=0, extent=90, style=tk.ARC, outline=outline, width=width, tags=tags)
        canvas.create_arc(x2 - d, y2 - d, x2, y2, start=270, extent=90, style=tk.ARC, outline=outline, width=width, tags=tags)
        canvas.create_arc(x1, y2 - d, x1 + d, y2, start=180, extent=90, style=tk.ARC, outline=outline, width=width, tags=tags)


class PillButton(tk.Canvas):
    """Canvas-backed smooth rounded pill button with hover and active toggle support."""

    def __init__(
        self,
        parent: tk.Misc,
        text: str,
        command,
        font: tuple,
        bg_parent: str,
        fill: str = THEME["surface"],
        hover_fill: str = THEME["surface_hover"],
        fg: str = THEME["fg_soft"],
        outline: str = THEME["border"],
        radius: int = 14,
        padx: int = 12,
        height: int = 30,
        active_fill: str = THEME["deepthink_bg"],
        active_fg: str = THEME["deepthink_fg"],
        active_outline: str = THEME["deepthink_border"],
        active: bool = False,
        disabled: bool = False,
    ) -> None:
        self._text = text
        self._command = command
        self._font = font
        self._bg_parent = bg_parent
        self._fill = fill
        self._hover_fill = hover_fill
        self._fg = fg
        self._outline = outline
        self._radius = radius
        self._padx = padx
        self._height = height
        self._active_fill = active_fill
        self._active_fg = active_fg
        self._active_outline = active_outline
        self._active = active
        self._disabled = disabled
        self._hovered = False

        tmp_font = tkfont.Font(font=font)
        text_w = tmp_font.measure(text)
        width = max(height, text_w + padx * 2)
        super().__init__(
            parent,
            width=width,
            height=height,
            bg=bg_parent,
            highlightthickness=0,
            bd=0,
            cursor="hand2" if not disabled else "arrow",
        )
        self._redraw()
        self.bind("<Enter>", self._on_enter)
        self.bind("<Leave>", self._on_leave)
        self.bind("<ButtonRelease-1>", self._on_click)

    def _measure_resize(self) -> None:
        tmp_font = tkfont.Font(font=self._font)
        text_w = tmp_font.measure(self._text)
        self.configure(width=max(self._height, text_w + self._padx * 2))

    def set_text(self, text: str) -> None:
        if text != self._text:
            self._text = text
            self._measure_resize()
            self._redraw()

    def set_active(self, active: bool) -> None:
        if bool(active) != self._active:
            self._active = bool(active)
            self._redraw()

    def set_disabled(self, disabled: bool) -> None:
        self._disabled = bool(disabled)
        self.configure(cursor="arrow" if self._disabled else "hand2")
        self._redraw()

    def set_colors(self, fill: str | None = None, fg: str | None = None, outline: str | None = None) -> None:
        if fill is not None:
            self._fill = fill
        if fg is not None:
            self._fg = fg
        if outline is not None:
            self._outline = outline
        self._redraw()

    def _redraw(self) -> None:
        self.delete("all")
        w = int(self.cget("width"))
        h = int(self.cget("height"))
        if self._disabled:
            fill, fg, outline = THEME["surface"], THEME["muted"], THEME["border"]
        elif self._active:
            fill, fg, outline = self._active_fill, self._active_fg, self._active_outline
        else:
            fill = self._hover_fill if self._hovered else self._fill
            fg = self._fg
            outline = self._outline

        draw_rounded_box(self, 1, 1, w - 2, h - 2, self._radius, fill=fill, outline=outline, width=1)
        self.create_text(w / 2, h / 2, text=self._text, fill=fg, font=self._font)

    def _on_enter(self, _e=None) -> None:
        if not self._disabled:
            self._hovered = True
            self._redraw()

    def _on_leave(self, _e=None) -> None:
        self._hovered = False
        self._redraw()

    def _on_click(self, _e=None) -> None:
        if not self._disabled and callable(self._command):
            self._command()
