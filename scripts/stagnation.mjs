import { computePngAhash, hammingDistance } from './task.mjs';

const NON_MUTATING_ACTIONS = new Set([
  'wait',
  'wait_until',
  'list_monitors',
  'screenshot',
  'elements',
  'open',
  'stop',
  'close',
]);

const POINTER_ACTIONS = new Set(['click', 'double_click', 'right_click', 'click_mark']);

export function isMutatingDesktopAction(action) {
  return Boolean(action) && !NON_MUTATING_ACTIONS.has(action);
}

function safeComputeHash(image) {
  if (!image) return null;
  try {
    return computePngAhash(image);
  } catch {
    return null;
  }
}

/**
 * Computes visual and window delta between consecutive captures using the existing 16x16 ahash.
 * Crops are ignored for full-screen comparison so 1:1 zoom inspections do not trigger false deltas.
 */
export function computeScreenDelta({
  prevHash = null,
  nextImage = null,
  prevWindowTitle = '',
  nextWindowTitle = '',
  action = '',
  prevNoOpCount = 0,
  isCrop = false,
} = {}) {
  if (isCrop) {
    return { screenDelta: null, nextHash: prevHash, nextNoOpCount: prevNoOpCount };
  }
  const nextHash = safeComputeHash(nextImage);
  const prevWin = String(prevWindowTitle ?? '').trim();
  const nextWin = String(nextWindowTitle ?? '').trim();
  const windowChanged = Boolean(prevWin && nextWin && prevWin !== nextWin);

  let hashDistance;
  let screenChanged = null;
  if (prevHash && nextHash) {
    hashDistance = hammingDistance(prevHash, nextHash);
    screenChanged = windowChanged || hashDistance > 4;
  } else if (windowChanged) {
    screenChanged = true;
  }

  let noOpCount = prevNoOpCount;
  if (isMutatingDesktopAction(action)) {
    if (screenChanged === false && !windowChanged) {
      noOpCount = prevNoOpCount + 1;
    } else if (screenChanged === true || windowChanged) {
      noOpCount = 0;
    }
  } else if (screenChanged === true || windowChanged) {
    noOpCount = 0;
  }

  return {
    screenDelta: {
      screenChanged,
      windowChanged,
      ...(hashDistance !== undefined ? { hashDistance } : {}),
      noOpCount,
    },
    nextHash: nextHash ?? prevHash,
    nextNoOpCount: noOpCount,
  };
}

/**
 * Detects stuck loops: repeated no-op mutating actions, same-cell/same-mark clicks without
 * visual change, and A<->B screen oscillations.
 */
export function createStagnationGuard() {
  let lastTarget = null;
  let sameTargetCount = 0;
  const recentHashes = [];

  return {
    record({ decision = {}, screenDelta = null, screenHash = null, windowTitle = '', reply = null } = {}) {
      const action = decision.action;
      if (POINTER_ACTIONS.has(action)) {
        const sameAction = lastTarget && lastTarget.action === action;
        const sameMark = sameAction && decision.mark !== undefined && decision.mark === lastTarget.mark;
        const nearPoint = sameAction
          && Number.isFinite(decision.x) && Number.isFinite(decision.y)
          && Number.isFinite(lastTarget.x) && Number.isFinite(lastTarget.y)
          && Math.hypot(decision.x - lastTarget.x, decision.y - lastTarget.y) <= 24;
        if ((sameMark || nearPoint) && screenDelta?.screenChanged === false) {
          sameTargetCount++;
        } else if (screenDelta?.screenChanged === true || !sameAction || (!sameMark && !nearPoint)) {
          sameTargetCount = 0;
        }
        lastTarget = {
          action,
          x: decision.x,
          y: decision.y,
          mark: decision.mark,
          windowTitle: String(windowTitle ?? ''),
        };
      } else if (action === 'key' && decision.until) {
        const keySig = JSON.stringify(decision.keys ?? []);
        const sameKeyUntil = lastTarget && lastTarget.action === 'key_until' && lastTarget.keySig === keySig;
        if (reply?.status === 'timeout' && screenDelta?.screenChanged === false && sameKeyUntil) {
          sameTargetCount++;
        } else if (reply?.status === 'matched' || screenDelta?.screenChanged === true || !sameKeyUntil) {
          sameTargetCount = 0;
        }
        lastTarget = { action: 'key_until', keySig, windowTitle: String(windowTitle ?? '') };
      } else if (isMutatingDesktopAction(action)) {
        sameTargetCount = 0;
        lastTarget = null;
      }

      let oscillating = false;
      if (screenHash && isMutatingDesktopAction(action)) {
        recentHashes.push(screenHash);
        if (recentHashes.length > 6) recentHashes.shift();
        if (recentHashes.length >= 4) {
          const n = recentHashes.length;
          const h3 = recentHashes[n - 1];
          const h2 = recentHashes[n - 2];
          const h1 = recentHashes[n - 3];
          const h0 = recentHashes[n - 4];
          if (hammingDistance(h3, h1) <= 4 && hammingDistance(h2, h0) <= 4 && hammingDistance(h3, h2) > 4) {
            oscillating = true;
          }
        }
      }

      const noOpCount = screenDelta?.noOpCount ?? 0;
      const stalled = noOpCount >= 2 || sameTargetCount >= 2 || oscillating;
      const forceImage = noOpCount >= 3 || sameTargetCount >= 2 || oscillating;

      let reason = null;
      let hint = '';
      if (oscillating) {
        reason = 'oscillating';
        hint = 'Stagnation detected (A<->B oscillation between two screens). Change strategy instead of repeating the same alternating clicks.';
      } else if (sameTargetCount >= 2) {
        reason = 'same_target_no_effect';
        hint = `Stagnation detected: repeated ${action} on the same target (${sameTargetCount + 1}x) produced no screen change. Try elements, screenshot with crop, scroll/PageDown, or another target.`;
      } else if (noOpCount >= 2) {
        reason = 'no_op_streak';
        hint = `Screen did not change after ${noOpCount} consecutive actions (noOpCount=${noOpCount}). Inspect the screen carefully and choose a different action or target.`;
      }

      return { stalled, forceImage, reason, hint, noOpCount, sameTargetCount, oscillating };
    },
  };
}
