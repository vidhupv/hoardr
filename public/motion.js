const flightDuration = 420;

function center(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function curve(time, start, first, second, end) {
  const rest = 1 - time;
  return rest ** 3 * start + 3 * rest ** 2 * time * first +
    3 * rest * time ** 2 * second + time ** 3 * end;
}

function flightFrames(card, target, sign, offset) {
  const transform = getComputedStyle(card).transform;
  const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
  const start = { x: matrix?.m41 ?? 0, y: matrix?.m42 ?? 0 };
  const rotation = matrix ? Math.atan2(matrix.b, matrix.a) * 180 / Math.PI : 0;

  // Both rectangles use the same viewport coordinates. The resulting translation
  // is relative to the deck, so the whole flight moves with the page when scrolling.
  const cardCenter = center(card.getBoundingClientRect());
  const targetCenter = center(target.getBoundingClientRect());
  const dx = targetCenter.x - cardCenter.x;
  const dy = targetCenter.y - cardCenter.y;
  const end = { x: start.x + dx, y: start.y + dy };
  const push = Math.min(148, Math.max(58, card.offsetWidth * .26) + Math.abs(offset) * .12);
  const settle = Math.min(53, card.offsetWidth * .10);
  const first = { x: start.x + sign * push, y: start.y + Math.max(4, dy * .10) };
  const second = { x: end.x + sign * settle, y: end.y - Math.max(21, dy * .50) };

  return Array.from({ length: 17 }, (_, frame) => {
    const time = frame / 16;
    const progress = 1 - (1 - time) ** 1.45;
    const x = curve(progress, start.x, first.x, second.x, end.x);
    const y = curve(progress, start.y, first.y, second.y, end.y);
    const tilt = curve(progress, rotation, sign * 23, sign * 23, sign * 7);
    const shrink = Math.max(0, (progress - .17) / .83);
    const scale = 1 - .96 * shrink ** 1.55;
    const opacity = Math.min(1, (1 - time) / .24);
    return { transform: `translate(${x}px, ${y}px) rotate(${tilt}deg) scale(${scale})`, opacity };
  });
}

function play(element, frames, timing) {
  if (element) void element.animate(frames, timing).finished.catch(() => {});
}

function acknowledge(destination, target, sign, reduced) {
  if (reduced) {
    play(target, [
      { filter: 'none' },
      { filter: 'brightness(1.18)', offset: .34 },
      { filter: 'none' },
    ], { delay: 35, duration: 150, easing: 'ease-out' });
    return;
  }

  const movingPart = target.querySelector(sign === -1 ? '.trash-lid' : '.folder-flap');
  const open = sign === -1 ? 'translate(6px, -17px) rotate(13deg)' : 'scaleY(.85) translateY(4px)';
  play(movingPart, [
    { transform: 'none' },
    { transform: open, offset: .35 },
    { transform: 'none', offset: .74 },
    { transform: 'translateY(2px)', offset: .84 },
    { transform: 'none' },
  ], { delay: 268, duration: 235, easing: 'ease-out' });

  play(target, [
    { scale: '1', filter: 'none' },
    { scale: '.94 1.04', filter: 'brightness(1.12)', offset: .36 },
    { scale: '1.04 .97', filter: 'none', offset: .6 },
    { scale: '1', filter: 'none' },
  ], { delay: 361, duration: 184, easing: 'ease-out' });

  if (target !== destination && sign > 0) {
    play(target.querySelector('.folder-letter'), [
      { transform: 'none' },
      { transform: 'translateY(8px)', offset: .64 },
      { transform: 'none' },
    ], { delay: 324, duration: 176, easing: 'ease-out' });
  }
}

export async function flyToDestination(card, destination, direction, offset = 0, reduced = false) {
  const sign = direction === 'trash' ? -1 : 1;
  const target = destination.querySelector(sign === -1 ? '#trash-target' : '#keep-target') ?? destination;
  const stamp = card.querySelector(sign === -1 ? '.stamp-trash' : '.stamp-keep');
  const stampAnimation = stamp?.animate([
    { opacity: Number(getComputedStyle(stamp).opacity) },
    { opacity: 1 },
  ], { duration: 80, fill: 'forwards' });
  const animation = card.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : flightFrames(card, target, sign, offset), {
    duration: reduced ? 110 : flightDuration,
    easing: reduced ? 'ease-out' : 'linear',
    fill: 'forwards',
  });
  acknowledge(destination, target, sign, reduced);
  try {
    await animation.finished;
  } catch {
    // A removed or interrupted card can still commit its review decision.
  } finally {
    animation.cancel();
    stampAnimation?.cancel();
  }
}
