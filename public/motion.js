const approachDuration = 500;
const dropDuration = 190;
const settleDuration = 160;

function animateArrival(target, trash, slowFactor) {
  const lid = target.querySelector(trash ? '.trash-lid' : '.folder-flap');
  const open = trash ? 'translate(15px, -30px) rotate(22deg)' : 'skewX(-12deg) scaleY(.82)';
  const catchTime = approachDuration + dropDuration;
  const total = catchTime + settleDuration;
  const closing = lid.animate([
    { transform: getComputedStyle(lid).transform },
    { transform: open, offset: .3, easing: 'linear' },
    { transform: open, offset: (catchTime - 35) / total, easing: 'cubic-bezier(.45,0,1,.5)' },
    { transform: 'none', offset: .88 },
    { transform: trash ? 'translateY(-2px)' : 'scaleY(.97)', offset: .94 },
    { transform: 'none' },
  ], { duration: total * slowFactor });
  const impact = target.animate([
    { transform: 'none' },
    { transform: 'translateY(5px) scale(1.04, .94)', offset: .35 },
    { transform: 'translateY(-2px) scale(.97, 1.03)', offset: .68 },
    { transform: 'none' },
  ], { delay: (catchTime - 20) * slowFactor, duration: (settleDuration + 20) * slowFactor, easing: 'ease-out' });
  return [closing, impact];
}

function flightFrames(card, target, trash, offset) {
  const sign = trash ? -1 : 1;
  const transform = getComputedStyle(card).transform;
  const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
  const startX = matrix?.m41 ?? 0;
  const startY = matrix?.m42 ?? 0;
  const rotation = matrix ? Math.atan2(matrix.b, matrix.a) * 180 / Math.PI : 0;
  const rect = card.getBoundingClientRect();
  const artwork = target.querySelector('svg');
  // The card travels to the mouth drawn inside the SVG instead of its outer box.
  const mouth = new DOMPoint(trash ? 65 : 72, trash ? 40 : 57).matrixTransform(artwork.getScreenCTM());
  const x = startX + mouth.x - (rect.left + rect.width / 2);
  const y = startY + mouth.y - (rect.top + rect.height / 2);
  const artWidth = artwork.getBoundingClientRect().width;
  const scale = Math.min(.18, artWidth * .46 / card.offsetWidth, artWidth * .31 / card.offsetHeight);
  const halfHeight = card.offsetHeight * scale / 2;
  const total = approachDuration + dropDuration;
  const pose = (x, y, angle, size) => `translate(${x}px, ${y}px) rotate(${angle}deg) scale(${size})`;

  return [
    { transform: pose(startX, startY, rotation, 1), easing: 'cubic-bezier(.24,.06,.47,1)' },
    { transform: pose(startX + (x - startX) * .58 + sign * (55 + Math.min(24, Math.abs(offset) * .1)),
      startY + (y - startY) * .25 - 18, sign * 24, .72), offset: .35, easing: 'cubic-bezier(.25,.2,.2,1)' },
    { transform: pose(x, y - halfHeight - 7, sign * 8, scale),
      offset: approachDuration / total, easing: 'cubic-bezier(.55,.02,.85,.6)' },
    { transform: pose(x, y + halfHeight + 7, 0, scale) },
  ];
}

export async function flyToDestination(card, destination, direction, offset, reduced, slowFactor, registerSpeedup) {
  const trash = direction === 'trash';
  const target = destination.querySelector(trash ? '#trash-target' : '#keep-target');
  const stamp = card.querySelector(trash ? '.stamp-trash' : '.stamp-keep');
  const stampAnimation = stamp.animate([{ opacity: 1 }], { duration: 110, fill: 'both' });
  const flight = card.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : flightFrames(card, target, trash, offset), {
    duration: reduced ? 110 : (approachDuration + dropDuration) * slowFactor,
    fill: 'forwards',
    easing: reduced ? 'ease-out' : 'linear',
  });

  const arrival = reduced ? [] : animateArrival(target, trash, slowFactor);
  registerSpeedup?.(rate => {
    for (const animation of [flight, stampAnimation, ...arrival]) {
      if (animation.playState === 'finished') continue;
      if (typeof animation.updatePlaybackRate === 'function') animation.updatePlaybackRate(rate);
      else animation.playbackRate = rate;
    }
  });
  try {
    await flight.finished;
    // The opaque front of the destination covers the card by this point.
    card.style.visibility = 'hidden';
    await Promise.all(arrival.map(animation => animation.finished));
  } finally {
    flight.cancel();
    stampAnimation.cancel();
    for (const animation of arrival) animation.cancel();
    card.style.removeProperty('visibility');
  }
}
