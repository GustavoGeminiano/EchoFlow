/**
 * Execution profiles: one knob for capture size/format, model choice and screenshot policy.
 * Widths come from the Wave 1 grounding sweep documented on DEFAULT_BALANCED_MAX_WIDTH in desktop.ts.
 */
export type ProfileName = 'eco' | 'balanced' | 'max';

export interface ExecutionProfile {
  name: ProfileName;
  /** Prefer UI Automation (elements/click_mark/target_act) and only look at pixels when it fails. */
  accessibilityFirst: boolean;
  /** Whether actions other than screenshot return an image when includeImage is not given. */
  includeImageDefault: boolean;
  /** undefined = native resolution. */
  maxWidth: number | undefined;
  format: 'png' | 'jpeg';
  quality: number;
  claudeModel: string;
  agyEffort: 'low' | 'medium' | 'high';
  localVlm: string;
  imageBuffer: { keep: number; compactAt: number };
  /** Max human-like mouse glide duration in ms (0 = instant). */
  mouseGlideMs: number;
}

export const PROFILES: Readonly<Record<ProfileName, Readonly<ExecutionProfile>>> = Object.freeze({
  // 1024 px: 83.3% hard accuracy with 56% fewer vision tokens than native.
  eco: Object.freeze({
    name: 'eco', accessibilityFirst: true, includeImageDefault: false,
    maxWidth: 1024, format: 'jpeg', quality: 68,
    claudeModel: 'haiku', agyEffort: 'low', localVlm: 'lfm3-vl',
    imageBuffer: Object.freeze({ keep: 2, compactAt: 4 }),
    mouseGlideMs: 0,
  }),
  // 1280 px: 90.0% hard accuracy (native 86.7%) with 32% fewer vision tokens.
  balanced: Object.freeze({
    name: 'balanced', accessibilityFirst: false, includeImageDefault: true,
    maxWidth: 1280, format: 'jpeg', quality: 75,
    claudeModel: 'sonnet', agyEffort: 'medium', localVlm: 'lfm3-vl',
    imageBuffer: Object.freeze({ keep: 4, compactAt: 6 }),
    mouseGlideMs: 320,
  }),
  // Native PNG for dense visual apps (icon galleries); pair with screenshot crop for tiny targets.
  max: Object.freeze({
    name: 'max', accessibilityFirst: false, includeImageDefault: true,
    maxWidth: undefined, format: 'png', quality: 90,
    claudeModel: 'sonnet', agyEffort: 'medium', localVlm: 'lfm3-vl',
    imageBuffer: Object.freeze({ keep: 4, compactAt: 6 }),
    mouseGlideMs: 420,
  }),
});

export const PROFILE_NAMES = Object.keys(PROFILES) as ProfileName[];

export function isProfileName(value: unknown): value is ProfileName {
  return typeof value === 'string' && Object.hasOwn(PROFILES, value);
}

/**
 * Resolves a profile by name; with no argument reads ECHOFLOW_PROFILE.
 * Returns undefined when unset (legacy native/PNG behavior) and throws on an unknown name.
 */
export function resolveProfile(nameOrEnv?: string | null | NodeJS.ProcessEnv): Readonly<ExecutionProfile> | undefined {
  const raw = nameOrEnv === undefined ? process.env.ECHOFLOW_PROFILE
    : typeof nameOrEnv === 'object' && nameOrEnv !== null ? nameOrEnv.ECHOFLOW_PROFILE
    : nameOrEnv;
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!name) return undefined;
  if (!isProfileName(name)) throw new Error(`Unknown profile "${raw}". Use one of: ${PROFILE_NAMES.join(', ')}`);
  return PROFILES[name];
}
