const EYE_AREA_WIDTH = 212;
const EYE_AREA_HEIGHT = 120;
const EYE_RX = 14;
const EYE_RY = 19;
const EYE_EDGE_PADDING_X = 0;
const EYE_EDGE_PADDING_Y_UP = 0;
const EYE_EDGE_PADDING_Y_DOWN = 2;
const CURSOR_INFLUENCE = 0.36;
const EYE_AMPLITUDE_X = 1.3;
const EYE_AMPLITUDE_Y = 1.55;
const EYE_AMPLITUDE_Y_UP = 1.2;
const MAX_EYE_PAN_Y = 18;
const MAX_EYE_PAN_X = 24;
const PAN_DEADZONE_X = 0.18;
const PAN_DEADZONE_Y = 0.32;
const LEFT_EYE = { cx: 72, cy: 60 };
const RIGHT_EYE = { cx: 140, cy: 60 };
const EYES_CENTER = {
  x: (LEFT_EYE.cx + RIGHT_EYE.cx) / 2,
  y: LEFT_EYE.cy,
};

const SHAKE_WINDOW_MS = 4000;
const SHAKE_DISTANCE_THRESHOLD = 2400;
const SHAKE_MIN_VELOCITY = 1.8;
const GLITCH_DURATION_MS = 1000;
const GLITCH_COOLDOWN_MS = 3000;
const EYES_EXIT_MS = 460;
const MESSAGE_EXIT_MS = 300;
const EYES_ENTER_MS = 500;

const GRAVITY = 1450;
const JUMP_VELOCITY = -1320;
const BOUNCE_DAMPING = 0.18;
const SETTLE_VELOCITY = 50;
const MAX_BOUNCES = 1;
const SQUASH_DECAY = 0.82;

const eyeArea = document.getElementById("eyeArea");
const eyesMotion = document.getElementById("eyesMotion");
const eyesGroup = document.getElementById("eyesGroup");
const eyeMessage = document.getElementById("eyeMessage");
const characterGroup = document.getElementById("characterGroup");
const characterShadow = document.getElementById("characterShadow");
const characterShadowCore = document.getElementById("characterShadowCore");

const offsetBounds = {
  minX:
    Math.max(EYE_RX - LEFT_EYE.cx, EYE_RX - RIGHT_EYE.cx) + EYE_EDGE_PADDING_X,
  maxX:
    Math.min(
      EYE_AREA_WIDTH - EYE_RX - LEFT_EYE.cx,
      EYE_AREA_WIDTH - EYE_RX - RIGHT_EYE.cx
    ) - EYE_EDGE_PADDING_X,
  minY: EYE_RY - LEFT_EYE.cy + EYE_EDGE_PADDING_Y_UP,
  maxY: EYE_AREA_HEIGHT - EYE_RY - LEFT_EYE.cy - EYE_EDGE_PADDING_Y_DOWN,
};

let targetOffset = { x: 0, y: 0 };
let currentOffset = { x: 0, y: 0 };
let eyeAnimationFrame = null;

let jumpY = 0;
let jumpVy = 0;
let jumpLastTime = 0;
let bounceCount = 0;
let isJumping = false;
let lastJumpTime = 0;
let visualSquash = 0;

let isGlitchActive = false;
let glitchCooldown = false;
let glitchTimeout = null;
let shakePoints = [];
let lastPointer = null;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getEyeAreaScale() {
  const rect = eyeArea.getBoundingClientRect();
  return rect.width / EYE_AREA_WIDTH;
}

function getEyeCenterScreen() {
  const rect = eyeArea.getBoundingClientRect();
  const scale = getEyeAreaScale();

  return {
    x: rect.left + EYES_CENTER.x * scale,
    y: rect.top + EYES_CENTER.y * scale,
  };
}

function updateTargetOffset(clientX, clientY) {
  const center = getEyeCenterScreen();
  const dx = clientX - center.x;
  const dy = clientY - center.y;
  const distance = Math.hypot(dx, dy);

  if (distance < 1) {
    targetOffset = { x: 0, y: 0 };
    return;
  }

  const influence = Math.hypot(window.innerWidth, window.innerHeight) * CURSOR_INFLUENCE;
  const strength = 1 - Math.exp(-distance / influence);
  const dirX = dx / distance;
  const dirY = dy / distance;

  const reachX = Math.min(1, strength * EYE_AMPLITUDE_X);
  const reachY = Math.min(1, strength * EYE_AMPLITUDE_Y);
  const yReach =
    dirY < 0 ? Math.min(1, reachY * EYE_AMPLITUDE_Y_UP) : reachY;
  const yExtent = dirY >= 0 ? offsetBounds.maxY : Math.abs(offsetBounds.minY);

  targetOffset = {
    x: clamp(dirX * reachX * offsetBounds.maxX, offsetBounds.minX, offsetBounds.maxX),
    y: clamp(dirY * yReach * yExtent, offsetBounds.minY, offsetBounds.maxY),
  };
}

function panWithDeadzone(value, deadzone) {
  const abs = Math.abs(value);
  if (abs <= deadzone) {
    return 0;
  }

  const sign = Math.sign(value);
  const t = (abs - deadzone) / (1 - deadzone);
  const smooth = t * t * (3 - 2 * t);

  return sign * smooth;
}

function getEyePanState(offset) {
  const rawPanX = clamp(offset.x / offsetBounds.maxX, -1, 1);
  const rawPanY = clamp(offset.y / offsetBounds.maxY, -1, 1);
  const panX = panWithDeadzone(rawPanX, PAN_DEADZONE_X);
  const panY = panWithDeadzone(rawPanY, PAN_DEADZONE_Y);
  const edge = Math.min(1, Math.hypot(panX, panY));
  const edgeBoost = 0.32 + 0.68 * edge * edge;

  const rotateY = panX * MAX_EYE_PAN_Y * edgeBoost;
  const rotateX = -panY * MAX_EYE_PAN_X * edgeBoost;
  const scale = Math.max(
    0.68,
    Math.cos((rotateY * Math.PI) / 180) * Math.cos((rotateX * Math.PI) / 180)
  );

  return {
    rotateY,
    rotateX,
    scale,
    translateZ: -Math.abs(panX) * 3.5 * edgeBoost,
  };
}

function clearEyeTransforms() {
  eyesGroup.style.transform = "";
}

function applyEyeOffset(offset) {
  eyesMotion.setAttribute(
    "transform",
    `translate(${offset.x.toFixed(2)}, ${offset.y.toFixed(2)})`
  );

  const pan = getEyePanState(offset);

  eyesGroup.style.transform =
    `rotateY(${pan.rotateY.toFixed(2)}deg) ` +
    `rotateX(${pan.rotateX.toFixed(2)}deg) ` +
    `scale3d(${pan.scale.toFixed(3)}, ${pan.scale.toFixed(3)}, 1) ` +
    `translate3d(0, 0, ${pan.translateZ.toFixed(2)}px)`;
}

function animateEyes() {
  const deltaX = targetOffset.x - currentOffset.x;
  const deltaY = targetOffset.y - currentOffset.y;
  const deltaDistance = Math.hypot(deltaX, deltaY);
  const smoothing = clamp(0.055 + deltaDistance * 0.0018, 0.055, 0.12);

  currentOffset.x += deltaX * smoothing;
  currentOffset.y += deltaY * smoothing;

  applyEyeOffset(currentOffset);

  if (deltaDistance > 0.04) {
    eyeAnimationFrame = requestAnimationFrame(animateEyes);
  } else {
    eyeAnimationFrame = null;
  }
}

function scheduleEyeAnimation() {
  if (eyeAnimationFrame === null) {
    eyeAnimationFrame = requestAnimationFrame(animateEyes);
  }
}

function pruneShakePoints(now) {
  while (shakePoints.length && shakePoints[0].t < now - SHAKE_WINDOW_MS) {
    shakePoints.shift();
  }
}

function getShakeIntensity(now) {
  pruneShakePoints(now);

  if (shakePoints.length < 8) {
    return { distance: 0, velocity: 0, reversals: 0 };
  }

  let distance = 0;
  let reversals = 0;
  let peakVelocity = 0;

  for (let i = 1; i < shakePoints.length; i += 1) {
    const prev = shakePoints[i - 1];
    const curr = shakePoints[i];
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    const segment = Math.hypot(dx, dy);
    const dt = Math.max((curr.t - prev.t) / 1000, 0.001);

    distance += segment;
    peakVelocity = Math.max(peakVelocity, segment / dt);

    if (i > 1) {
      const prevDx = prev.x - shakePoints[i - 2].x;
      const prevDy = prev.y - shakePoints[i - 2].y;

      if (prevDx * dx < 0) {
        reversals += 1;
      }
      if (prevDy * dy < 0) {
        reversals += 1;
      }
    }
  }

  return { distance, velocity: peakVelocity, reversals };
}

function isShakeIntense(now) {
  const { distance, velocity, reversals } = getShakeIntensity(now);

  return (
    distance >= SHAKE_DISTANCE_THRESHOLD &&
    velocity >= SHAKE_MIN_VELOCITY &&
    reversals >= 10
  );
}

function triggerGlitch() {
  if (isGlitchActive || glitchCooldown) {
    return;
  }

  isGlitchActive = true;
  glitchCooldown = true;
  targetOffset = { x: 0, y: 0 };
  currentOffset = { x: 0, y: 0 };
  clearEyeTransforms();
  applyEyeOffset(currentOffset);
  shakePoints = [];
  lastPointer = null;

  eyesGroup.classList.remove("is-hidden", "is-entering");
  eyesGroup.classList.add("is-exiting");

  window.setTimeout(() => {
    eyesGroup.classList.remove("is-exiting");
    eyesGroup.classList.add("is-hidden");
    eyeMessage.classList.add("is-visible", "is-entering");

    window.requestAnimationFrame(() => {
      eyeMessage.classList.remove("is-entering");
    });
  }, EYES_EXIT_MS);

  glitchTimeout = window.setTimeout(() => {
    eyeMessage.classList.add("is-exiting");

    window.setTimeout(() => {
      eyeMessage.classList.remove("is-visible", "is-exiting");
      eyesGroup.classList.remove("is-hidden");
      eyesGroup.classList.add("is-entering");

      window.setTimeout(() => {
        eyesGroup.classList.remove("is-entering");
        isGlitchActive = false;
        glitchTimeout = null;

        window.setTimeout(() => {
          glitchCooldown = false;
        }, GLITCH_COOLDOWN_MS);
      }, EYES_ENTER_MS);
    }, MESSAGE_EXIT_MS);
  }, EYES_EXIT_MS + GLITCH_DURATION_MS);
}

function trackShake(clientX, clientY, now) {
  if (isGlitchActive) {
    return;
  }

  shakePoints.push({ x: clientX, y: clientY, t: now });

  if (isShakeIntense(now)) {
    triggerGlitch();
  }
}

function handlePointerMove(event) {
  const now = performance.now();

  if (!isGlitchActive) {
    updateTargetOffset(event.clientX, event.clientY);
    scheduleEyeAnimation();
  }

  trackShake(event.clientX, event.clientY, now);
  lastPointer = { x: event.clientX, y: event.clientY, t: now };
}

function handlePointerLeave() {
  if (!isGlitchActive) {
    targetOffset = { x: 0, y: 0 };
    scheduleEyeAnimation();
  }

  shakePoints = [];
  lastPointer = null;
}

function getJumpPeak() {
  return (JUMP_VELOCITY * JUMP_VELOCITY) / (2 * GRAVITY);
}

function updateCharacterTransform() {
  const peak = getJumpPeak();
  const heightRatio = clamp(Math.abs(jumpY) / peak, 0, 1);
  const airStretch = heightRatio * 0.022;

  visualSquash *= SQUASH_DECAY;

  const scaleX = 1 + airStretch + visualSquash * 0.05;
  const scaleY = 1 - airStretch * 0.55 - visualSquash * 0.035;

  characterGroup.style.transform = `translate3d(0, ${jumpY.toFixed(2)}px, 0) scale(${scaleX}, ${scaleY})`;

  const shadowScale = clamp(1 - heightRatio * 0.55, 0.25, 1);
  const shadowOpacity = clamp(1 - heightRatio * 0.78, 0.14, 1);

  characterShadowCore.style.transform = `scale(${shadowScale})`;
  characterShadowCore.style.opacity = String(shadowOpacity);
}

function landCharacter() {
  jumpY = 0;
  jumpVy = 0;
  isJumping = false;
  bounceCount = 0;
  updateCharacterTransform();
}

function animateJump(timestamp) {
  if (!jumpLastTime) {
    jumpLastTime = timestamp;
    requestAnimationFrame(animateJump);
    return;
  }

  const dt = Math.min((timestamp - jumpLastTime) / 1000, 0.018);
  jumpLastTime = timestamp;

  const prevVy = jumpVy;
  jumpVy += GRAVITY * dt;
  const nextY = jumpY + jumpVy * dt;

  if (nextY >= 0 && prevVy > 0) {
    jumpY = 0;
    const impactSpeed = jumpVy;
    visualSquash = clamp(impactSpeed / 2800, 0.08, 0.35);

    if (impactSpeed > SETTLE_VELOCITY && bounceCount < MAX_BOUNCES) {
      jumpVy = -impactSpeed * BOUNCE_DAMPING;
      bounceCount += 1;
    } else {
      landCharacter();
      jumpLastTime = 0;
      return;
    }
  } else {
    jumpY = nextY;
  }

  updateCharacterTransform();
  requestAnimationFrame(animateJump);
}

function startJump() {
  if (isJumping) {
    return;
  }

  isJumping = true;
  bounceCount = 0;
  visualSquash = 0;
  jumpY = 0;
  jumpVy = JUMP_VELOCITY;
  jumpLastTime = 0;
  requestAnimationFrame(animateJump);
}

function handleClick(event) {
  if (event.target.closest("button")) {
    return;
  }

  const now = performance.now();
  if (now - lastJumpTime < 400) {
    return;
  }

  lastJumpTime = now;
  startJump();
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

if (!reducedMotion.matches) {
  window.addEventListener("mousemove", handlePointerMove, { passive: true });
  window.addEventListener("mouseleave", handlePointerLeave);
  document.addEventListener("click", handleClick);
}

reducedMotion.addEventListener("change", (event) => {
  if (event.matches) {
    window.removeEventListener("mousemove", handlePointerMove);
    window.removeEventListener("mouseleave", handlePointerLeave);
    document.removeEventListener("click", handleClick);
    if (glitchTimeout) {
      window.clearTimeout(glitchTimeout);
    }
  } else {
    window.addEventListener("mousemove", handlePointerMove, { passive: true });
    window.addEventListener("mouseleave", handlePointerLeave);
    document.addEventListener("click", handleClick);
  }
});

updateCharacterTransform();
