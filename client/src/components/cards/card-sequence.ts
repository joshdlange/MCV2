export type Step = -1 | 1;
export type Point = { clientX: number; clientY: number };
export function swipeStep(start: Point, end: Point, elapsed: number): Step | 0 {
  const dx = end.clientX - start.clientX;
  const dy = end.clientY - start.clientY;
  if (elapsed > 800 || Math.abs(dx) < 54 || Math.abs(dx) < Math.abs(dy) * 1.8)
    return 0;
  return dx < 0 ? 1 : -1;
}
export function verticalIntent(start: Point, end: Point) {
  const dy = Math.abs(end.clientY - start.clientY);
  return dy > 12 && dy > Math.abs(end.clientX - start.clientX);
}
export function orderedIds(ids: number[], anchor: number) {
  return ids.includes(anchor) ? [...new Set(ids)] : [anchor];
}
// Pin the current card through a removal. Skip removed neighbors without
// admitting unrelated new results or accepting a background re-sort.
export function availableIds(
  order: number[],
  current: number,
  live: Set<number>,
) {
  return order.filter((id) => id === current || live.has(id));
}
