import "./card-navigation.css";
import { useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  swipeStep,
  verticalIntent,
  type Step,
  type Point,
} from "./card-sequence";

const interactive =
  "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=combobox],[role=listbox],[role=slider],[role=menu],[role=tablist],[role=spinbutton],[role=radiogroup],[aria-haspopup],[data-no-card-nav]";
const hintKey = "mcv:card-swipe-seen";
function canShowHint() {
  try {
    return (
      matchMedia("(any-pointer: coarse)").matches &&
      !localStorage.getItem(hintKey)
    );
  } catch {
    return false;
  }
}
function blocked(root: HTMLElement, element: EventTarget | null) {
  if (
    !(element instanceof Element) ||
    !root.contains(element) ||
    element.closest(interactive)
  )
    return true;
  return (
    root.closest("[aria-hidden=true],[inert]") != null ||
    element.closest("[role=dialog],[role=alertdialog]") !== root
  );
}

export function useCardNavigation(
  index: number,
  count: number,
  move: (step: Step) => void,
  locked = false,
  more = false,
  total?: number,
) {
  const gesture = useRef<(Point & { time: number; id: number }) | null>(null);
  const [hint, setHint] = useState(canShowHint);
  const show = index >= 0 && (count > 1 || more);
  const allowed = (step: Step) =>
    show && !locked && (step < 0 ? index > 0 : index + 1 < count || more);
  function go(step: Step) {
    if (!allowed(step)) return;
    gesture.current = null;
    setHint(false);
    move(step);
  }
  function unsafeTouch(e: TouchEvent<HTMLElement>) {
    return (
      !show ||
      locked ||
      e.defaultPrevented ||
      blocked(e.currentTarget, e.target) ||
      (e.target as Element).closest(
        "button,a,label,[role=button],[role=tab],video",
      ) ||
      document.activeElement?.closest(interactive) ||
      (window.visualViewport?.scale ?? 1) > 1.01 ||
      window.getSelection()?.isCollapsed === false
    );
  }
  const handlers = {
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.nativeEvent.isComposing ||
        blocked(e.currentTarget, e.target)
      )
        return;
      const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (step && allowed(step)) {
        e.preventDefault();
        e.stopPropagation();
        go(step);
      }
    },
    onTouchStart(e: TouchEvent<HTMLElement>) {
      gesture.current = null;
      if (e.touches.length !== 1 || unsafeTouch(e)) return;
      const { clientX, clientY, identifier } = e.touches[0];
      if (clientX < 32 || clientX > window.innerWidth - 32) return;
      gesture.current = { clientX, clientY, id: identifier, time: e.timeStamp };
    },
    onTouchCancel() {
      gesture.current = null;
    },
    onTouchMove(e: TouchEvent<HTMLElement>) {
      if (
        gesture.current &&
        (e.touches.length !== 1 ||
          verticalIntent(gesture.current, e.touches[0]))
      )
        gesture.current = null;
    },
    onTouchEnd(e: TouchEvent<HTMLElement>) {
      const start = gesture.current;
      gesture.current = null;
      const end = e.changedTouches[0];
      if (
        !start ||
        !end ||
        e.touches.length ||
        start.id !== end.identifier ||
        unsafeTouch(e)
      )
        return;
      const step = swipeStep(start, end, e.timeStamp - start.time);
      if (step) go(step);
    },
  };
  function arrow(step: Step) {
    const Icon = step < 0 ? ChevronLeft : ChevronRight;
    return (
      <Button
        type="button"
        variant="ghost"
        aria-label={step < 0 ? "Previous card" : "Next card"}
        aria-disabled={!allowed(step)}
        className="h-11 w-11 p-0 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white aria-disabled:opacity-30 aria-disabled:cursor-default"
        onClick={() => go(step)}
      >
        <Icon className="w-5 h-5" />
      </Button>
    );
  }
  const size = total ?? (more ? undefined : count);
  const bar = show ? (
    <nav
      aria-label="Card navigation"
      className="shrink-0 bg-gray-900 text-white flex items-center justify-center gap-3 px-2 py-1 border-b border-gray-700"
    >
      {arrow(-1)}
      <div className="min-w-0 text-center text-xs text-gray-300 tabular-nums">
        <span aria-live="polite" aria-atomic="true">
          Card {index + 1}
          {size != null && size >= count ? ` of ${size}` : ""}
        </span>
        {hint && (
          <div
            className="text-[11px] text-gray-400"
            ref={(node) => {
              if (node)
                try {
                  localStorage.setItem(hintKey, "1");
                } catch {}
            }}
          >
            Swipe left or right to explore
          </div>
        )}
      </div>
      {arrow(1)}
    </nav>
  ) : null;
  return { handlers, bar };
}
