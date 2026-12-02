import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface VirtualMessageListProps<T extends { id: string }> {
  items: readonly T[];
  getLayoutKey: (item: T) => string;
  estimateHeight: (item: T) => number;
  renderItem: (item: T) => ReactNode;
  gap?: number;
  overscan?: number;
  className?: string;
  ariaLabel?: string;
  onScrolledAwayChange?: (scrolledAway: boolean) => void;
  scrollToTopSignal?: number;
}

export function VirtualMessageList<T extends { id: string }>({
  items,
  getLayoutKey,
  estimateHeight,
  renderItem,
  gap = 6,
  overscan = 4,
  className,
  ariaLabel,
  onScrolledAwayChange,
  scrollToTopSignal = 0,
}: VirtualMessageListProps<T>) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const heightsRef = useRef<Map<string, number>>(new Map());
  const rowKeysRef = useRef<WeakMap<Element, string>>(new WeakMap());
  const sharedObserverRef = useRef<ResizeObserver | null>(null);
  const rafMeasureRef = useRef<number | null>(null);
  const rafScrollRef = useRef<number | null>(null);
  const prevWidthRef = useRef<number>(0);
  const prevTopIdRef = useRef<string | null>(null);
  const scrolledAwayRef = useRef(false);
  const prevScrollSignalRef = useRef(scrollToTopSignal);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);
  const [measureVersion, setMeasureVersion] = useState(0);

  const flushMeasureNow = useCallback(() => {
    setMeasureVersion((v) => v + 1);
  }, []);

  const scheduleMeasureFlush = useCallback(() => {
    if (rafMeasureRef.current !== null) return;
    rafMeasureRef.current = requestAnimationFrame(() => {
      rafMeasureRef.current = null;
      setMeasureVersion((v) => v + 1);
    });
  }, []);

  const getObserver = useCallback(() => {
    if (sharedObserverRef.current) return sharedObserverRef.current;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = rowKeysRef.current.get(entry.target);
        if (!key) continue;
        const targetEl = entry.target as HTMLElement;
        const height = Math.ceil(targetEl.offsetHeight || entry.contentRect.height);
        if (height <= 0) continue;
        const prev = heightsRef.current.get(key);
        if (prev === undefined || Math.abs(prev - height) > 0.5) {
          heightsRef.current.set(key, height);
          changed = true;
        }
      }
      if (changed) {
        scheduleMeasureFlush();
      }
    });
    sharedObserverRef.current = observer;
    return observer;
  }, [scheduleMeasureFlush]);

  const recordMeasuredHeight = useCallback(
    (layoutKey: string, height: number, syncFlush: boolean) => {
      if (height <= 0) return;
      const prev = heightsRef.current.get(layoutKey);
      if (prev === undefined || Math.abs(prev - height) > 0.5) {
        heightsRef.current.set(layoutKey, height);
        if (syncFlush) {
          flushMeasureNow();
        } else {
          scheduleMeasureFlush();
        }
      }
    },
    [flushMeasureNow, scheduleMeasureFlush],
  );

  // Clean up observer and animation frames, resetting refs so StrictMode remounts work cleanly.
  useEffect(() => {
    return () => {
      if (sharedObserverRef.current) {
        sharedObserverRef.current.disconnect();
        sharedObserverRef.current = null;
      }
      if (rafMeasureRef.current !== null) {
        cancelAnimationFrame(rafMeasureRef.current);
        rafMeasureRef.current = null;
      }
      if (rafScrollRef.current !== null) {
        cancelAnimationFrame(rafScrollRef.current);
        rafScrollRef.current = null;
      }
    };
  }, []);

  // Track viewport height and width (clear height cache on significant width change).
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    prevWidthRef.current = el.clientWidth;
    setViewportHeight(el.clientHeight || 480);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextH = entry.contentRect.height;
        const nextW = entry.contentRect.width;
        if (nextH > 0) {
          setViewportHeight((prev) => (Math.abs(prev - nextH) > 0.5 ? nextH : prev));
        }
        if (nextW > 0 && prevWidthRef.current > 0 && Math.abs(prevWidthRef.current - nextW) > 1) {
          prevWidthRef.current = nextW;
          heightsRef.current.clear();
          scheduleMeasureFlush();
        } else if (nextW > 0) {
          prevWidthRef.current = nextW;
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scheduleMeasureFlush]);

  // Prune stale layout keys when cache grows noticeably larger than active item count.
  useEffect(() => {
    const maxCache = items.length * 3 + 300;
    if (heightsRef.current.size <= maxCache) return;
    const validIds = new Set(items.map((item) => item.id));
    for (const key of heightsRef.current.keys()) {
      const sep = key.indexOf("|");
      const id = sep === -1 ? key : key.slice(0, sep);
      if (!validIds.has(id)) {
        heightsRef.current.delete(key);
      }
    }
  }, [items]);

  // Anchor scroll position when user has scrolled away from the top and new messages arrive at index 0.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    const nextTopId = items[0]?.id ?? null;
    const prevTopId = prevTopIdRef.current;
    prevTopIdRef.current = nextTopId;

    if (!el || !prevTopId || !nextTopId || prevTopId === nextTopId || el.scrollTop <= 16) {
      return;
    }

    const scanLimit = Math.min(items.length, 250);
    let shiftedIndex = -1;
    for (let i = 1; i < scanLimit; i += 1) {
      if (items[i]!.id === prevTopId) {
        shiftedIndex = i;
        break;
      }
    }
    if (shiftedIndex <= 0) return;

    let addedHeight = 0;
    for (let i = 0; i < shiftedIndex; i += 1) {
      const item = items[i]!;
      const h = heightsRef.current.get(getLayoutKey(item)) ?? estimateHeight(item);
      addedHeight += h + gap;
    }
    if (addedHeight > 0) {
      el.scrollTop += addedHeight;
      setScrollTop(el.scrollTop);
    }
  }, [items, getLayoutKey, estimateHeight, gap]);

  // Programmatic scroll-to-top trigger.
  useEffect(() => {
    if (scrollToTopSignal === prevScrollSignalRef.current) return;
    prevScrollSignalRef.current = scrollToTopSignal;
    const el = viewportRef.current;
    if (!el) return;
    const animationsOff = document.documentElement.dataset.animations === "off";
    el.scrollTo({
      top: 0,
      behavior: animationsOff ? "auto" : "smooth",
    });
  }, [scrollToTopSignal]);

  const registerRow = useCallback(
    (el: HTMLElement | null, layoutKey: string, action: "attach" | "detach") => {
      if (!el) return;
      if (action === "detach") {
        rowKeysRef.current.delete(el);
        sharedObserverRef.current?.unobserve(el);
        return;
      }
      const observer = getObserver();
      rowKeysRef.current.set(el, layoutKey);
      observer.observe(el);
      const measured = Math.ceil(el.offsetHeight);
      if (measured > 0) {
        recordMeasuredHeight(layoutKey, measured, true);
      }
    },
    [getObserver, recordMeasuredHeight],
  );

  const { offsets, totalHeight } = useMemo(() => {
    void measureVersion;
    const result = new Float64Array(items.length + 1);
    let cursor = 0;
    for (let i = 0; i < items.length; i += 1) {
      result[i] = cursor;
      const item = items[i]!;
      const h = heightsRef.current.get(getLayoutKey(item)) ?? estimateHeight(item);
      cursor += h + (i < items.length - 1 ? gap : 0);
    }
    result[items.length] = cursor;
    return { offsets: result, totalHeight: cursor };
  }, [items, getLayoutKey, estimateHeight, gap, measureVersion]);

  const { startIndex, endIndex } = useMemo(() => {
    if (items.length === 0) {
      return { startIndex: 0, endIndex: -1 };
    }

    let lo = 0;
    let hi = items.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const itemBottom = offsets[mid + 1]!;
      if (itemBottom <= scrollTop) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const firstVisible = lo;

    const bottomEdge = scrollTop + viewportHeight;
    lo = firstVisible;
    hi = items.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (offsets[mid]! <= bottomEdge) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const lastVisible = lo;

    return {
      startIndex: Math.max(0, firstVisible - overscan),
      endIndex: Math.min(items.length - 1, lastVisible + overscan),
    };
  }, [items.length, offsets, scrollTop, viewportHeight, overscan]);

  function handleScroll() {
    const el = viewportRef.current;
    if (!el || rafScrollRef.current !== null) return;
    rafScrollRef.current = requestAnimationFrame(() => {
      rafScrollRef.current = null;
      const currentEl = viewportRef.current;
      if (!currentEl) return;
      const nextTop = currentEl.scrollTop;
      setScrollTop(nextTop);
      const nextAway = nextTop > 120;
      if (nextAway !== scrolledAwayRef.current) {
        scrolledAwayRef.current = nextAway;
        onScrolledAwayChange?.(nextAway);
      }
    });
  }

  const topSpacer = startIndex > 0 ? offsets[startIndex]! : 0;
  const bottomSpacer =
    endIndex >= 0 && endIndex < items.length - 1
      ? Math.max(0, totalHeight - offsets[endIndex + 1]! + gap)
      : 0;

  const visibleSlices: ReactNode[] = [];
  for (let i = startIndex; i <= endIndex; i += 1) {
    const item = items[i]!;
    const layoutKey = getLayoutKey(item);
    visibleSlices.push(
      <VirtualRow key={item.id} layoutKey={layoutKey} registerRow={registerRow}>
        {renderItem(item)}
      </VirtualRow>,
    );
  }

  return (
    <div
      ref={viewportRef}
      className={className}
      role="region"
      aria-label={ariaLabel}
      onScroll={handleScroll}
    >
      <div
        className="virtual-list-inner"
        style={{ paddingTop: topSpacer, paddingBottom: bottomSpacer, gap }}
      >
        {visibleSlices}
      </div>
    </div>
  );
}

function VirtualRow({
  layoutKey,
  registerRow,
  children,
}: {
  layoutKey: string;
  registerRow: (el: HTMLElement | null, layoutKey: string, action: "attach" | "detach") => void;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    registerRow(el, layoutKey, "attach");
    return () => {
      registerRow(el, layoutKey, "detach");
    };
  }, [layoutKey, registerRow]);

  return (
    <div ref={rowRef} className="virtual-list-row">
      {children}
    </div>
  );
}
