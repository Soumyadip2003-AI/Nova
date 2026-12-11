"use client";

import { CrosshairIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PickedElement {
    tag: string;
    text: string;
    selector: string;
    fileHint?: string;
}

/**
 * Prepends concise target element context to a user's prompt so the coding
 * agent knows which element in the preview they clicked to edit.
 */
export function formatPromptWithTarget(prompt: string, target: PickedElement | null): string {
    if (!target) return prompt;
    const tag = target.tag.toLowerCase();
    const text = target.text.trim().replace(/\s+/g, " ").slice(0, 120);
    const parts = [`<${tag}>`];
    if (text) parts.push(`"${text}"`);
    if (target.selector) parts.push(`(selector: ${target.selector})`);
    if (target.fileHint) parts.push(`[file: ${target.fileHint}]`);
    return `[Target element: ${parts.join(" ")}]\n\n${prompt}`;
}

interface PickedElementChipProps {
    element: PickedElement;
    onClear: () => void;
    className?: string;
}

/** Dismissible pill shown above the chat input when a preview element is selected. */
export function PickedElementChip({ element, onClear, className }: PickedElementChipProps) {
    const cleaned = element.text.trim().replace(/\s+/g, " ");
    const displayText = cleaned.length > 48 ? `${cleaned.slice(0, 48)}…` : cleaned;
    const tooltip = [
        `<${element.tag.toLowerCase()}>`,
        element.selector,
        element.fileHint ? `(${element.fileHint})` : null,
    ]
        .filter(Boolean)
        .join(" · ");

    return (
        <div className={cn("px-3.5 pt-3", className)}>
            <div
                title={tooltip}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted/60 py-1 pl-2.5 pr-1.5 text-xs text-foreground"
            >
                <CrosshairIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="shrink-0 text-muted-foreground">Target:</span>
                <code className="shrink-0 font-mono text-[11px] font-medium text-foreground">
                    &lt;{element.tag.toLowerCase()}&gt;
                </code>
                {displayText && (
                    <span className="min-w-0 truncate text-foreground">
                        &ldquo;{displayText}&rdquo;
                    </span>
                )}
                <button
                    type="button"
                    onClick={onClear}
                    aria-label="Clear selected element"
                    className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <XIcon className="size-3.5" aria-hidden />
                </button>
            </div>
        </div>
    );
}

/**
 * Self-contained browser script that enables click-to-edit element selection
 * inside a preview frame and reports selections to the parent window via
 * `window.parent.postMessage({ type: "nova-element-picked", element }, "*")`.
 */
export const ELEMENT_PICKER_SCRIPT = `(() => {
  if (window.__novaElementPicker) return;
  let active = true;
  let hovered = null;
  const overlay = document.createElement("div");
  overlay.setAttribute("data-nova-picker-overlay", "true");
  Object.assign(overlay.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483647",
    border: "2px solid #0b1b33",
    background: "rgba(11, 27, 51, 0.08)",
    borderRadius: "4px",
    transition: "all 60ms ease-out",
    display: "none",
  });
  document.documentElement.appendChild(overlay);

  const buildSelector = (el) => {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 4) {
      let seg = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift("#" + CSS.escape(cur.id));
        break;
      }
      const cls = Array.from(cur.classList || []).filter((c) => c && !c.includes(":")).slice(0, 2);
      if (cls.length) seg += "." + cls.map((c) => CSS.escape(c)).join(".");
      parts.unshift(seg);
      cur = cur.parentElement;
    }
    return parts.join(" > ");
  };

  const hide = () => {
    overlay.style.display = "none";
    hovered = null;
  };

  const onMove = (e) => {
    if (!active) return;
    const target = e.target;
    if (!(target instanceof Element) || target === overlay) return;
    hovered = target;
    const r = target.getBoundingClientRect();
    overlay.style.display = "block";
    overlay.style.top = r.top + "px";
    overlay.style.left = r.left + "px";
    overlay.style.width = r.width + "px";
    overlay.style.height = r.height + "px";
  };

  const onClick = (e) => {
    if (!active) return;
    const target = e.target instanceof Element ? e.target : hovered;
    if (!target || target === overlay) return;
    e.preventDefault();
    e.stopPropagation();
    const text = (target.innerText || target.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 120);
    const fileHint = target.getAttribute("data-source-file") || target.getAttribute("data-file") || undefined;
    window.parent.postMessage({
      type: "nova-element-picked",
      element: {
        tag: target.tagName.toLowerCase(),
        text,
        selector: buildSelector(target),
        ...(fileHint ? { fileHint } : {}),
      },
    }, "*");
    active = false;
    hide();
  };

  const onKeyDown = (e) => {
    if (active && e.key === "Escape") {
      active = false;
      hide();
      window.parent.postMessage({ type: "nova-picker-cancel" }, "*");
    }
  };

  const onMessage = (e) => {
    if (e.data && e.data.type === "nova-picker-toggle") {
      active = Boolean(e.data.enabled);
      if (!active) hide();
    }
  };

  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("message", onMessage);
  window.__novaElementPicker = {
    setActive: (v) => { active = Boolean(v); if (!active) hide(); },
  };
})();`;
