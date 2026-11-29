"""Modular Desktop GUI package for HHR AI (`hhr --gui`)."""

from .app import HhrDesktopApp
from .bridge_client import BridgeClient
from .theme import THEME, PillButton, draw_rounded_box, pick_fonts
from .widgets import AssistantTurnCard, CodeBlockCard, ThinkingAccordion

__all__ = [
    "THEME",
    "PillButton",
    "draw_rounded_box",
    "pick_fonts",
    "ThinkingAccordion",
    "CodeBlockCard",
    "AssistantTurnCard",
    "BridgeClient",
    "HhrDesktopApp",
]
