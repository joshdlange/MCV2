import "./card-navigation.css";
import { Capacitor } from "@capacitor/core";
import { optimizedImageUrl } from "@/lib/utils";
import {
  useRef,
  useState,
  useEffect,
  type KeyboardEvent,
  type TouchEvent,
} from "react";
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
const hintKey = "mcv:card-art-swipe-seen";
const swipeLayout =
  "(max-width: 640px), (pointer: coarse), (any-pointer: coarse) and (hover: none)";
function useSwipeLayout() {
  const [mobile, setMobile] = useState(
    () =>
      Capacitor.isNativePlatform() || window.matchMedia(swipeLayout).matches,
  );
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const media = window.matchMedia(swipeLayout);
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return mobile;
}
function canShowHint() {
  try {
    return !localStorage.getItem(hintKey);
  } catch {
    return true;
  }
}

// Only the visible edge of each neighbor is painted. Never fetch a detail
// record or another result page for the sake of a preview.
function Peek({
  side,
  src,
}: {
  side: "previous" | "next";
  src?: string | null;
}) {
  return (
    <div className="card-peek" data-peek={side}>
      {src && (
        <img
          key={src}
          alt=""
          draggable={false}
          decoding="async"
          src={optimizedImageUrl(src, 160)}
          onError={(e) => {
            e.currentTarget.hidden = true;
          }}
        />
      )}
    </div>
  );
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
  const mobile = useSwipeLayout();
  const [hint, setHint] = useState(canShowHint);
  const show = index >= 0 && (count > 1 || more);
  const discover = show && mobile && hint;
  useEffect(() => {
    if (discover)
      try {
        localStorage.setItem(hintKey, "1");
      } catch {
        /* private browsing */
      }
  }, [discover]);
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
      !mobile ||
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
  const position =
    show && mobile ? (
      <span
        className="text-xs text-gray-400 tabular-nums"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="sr-only">Card </span>
        {index + 1}
        {size != null && size >= count ? ` of ${size}` : ""}
      </span>
    ) : null;
  function previews(image: (step: Step) => string | null | undefined) {
    if (!show || !mobile) return null;
    return (
      <div className="card-peeks" aria-hidden="true">
        {index > 0 && <Peek side="previous" src={image(-1)} />}
        {(index + 1 < count || more) && <Peek side="next" src={image(1)} />}
      </div>
    );
  }
  const bar =
    show && !mobile ? (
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
        </div>
        {arrow(1)}
      </nav>
    ) : null;
  const instruction = discover ? (
    <p className="mt-2 text-center text-xs text-gray-400">
      Swipe left or right to explore cards
    </p>
  ) : null;
  return { handlers, bar, position, previews, instruction };
}
