/**
 * Pure helpers for connection profile state management.
 *
 * This module intentionally has no DOM or SillyTavern runtime dependencies so
 * that the profile normalization and collection mutation rules can be unit
 * tested. Every value that crosses the persistence boundary (settings save,
 * reload or import) should pass through {@link normalizeProfile} so that the
 * stored representation of an "empty" configuration is always the same.
 */

/** Sentinel displayed in slash command enums for the absence of a profile. */
export const NONE = '<None>';

/** Placeholder shown in the UI for a deliberately empty profile field. */
export const EMPTY = '<Empty>';

/**
 * Profile commands whose empty-string result must be preserved instead of
 * being treated as "field not configured".
 */
export const ALLOW_EMPTY = [
    'stop-strings',
    'start-reply-with',
    'prompt-post-processing',
];

export const CC_COMMANDS = [
    'api',
    'preset',
    // Do not fix; CC needs to set the API twice because it could be overridden by the preset
    'api',
    'api-url',
    'model',
    'proxy',
    'stop-strings',
    'start-reply-with',
    'reasoning-template',
    'prompt-post-processing',
    'secret-id',
    'regex-preset',
];

export const TC_COMMANDS = [
    'api',
    'preset',
    'api-url',
    'model',
    'sysprompt',
    'sysprompt-state',
    'instruct',
    'context',
    'instruct-state',
    'tokenizer',
    'stop-strings',
    'start-reply-with',
    'reasoning-template',
    'secret-id',
    'regex-preset',
];

export const FANCY_NAMES = {
    'api': 'API',
    'api-url': 'Server URL',
    'preset': 'Settings Preset',
    'model': 'Model',
    'proxy': 'Proxy Preset',
    'sysprompt-state': 'Use System Prompt',
    'sysprompt': 'System Prompt Name',
    'instruct-state': 'Instruct Mode',
    'instruct': 'Instruct Template',
    'context': 'Context Template',
    'tokenizer': 'Tokenizer',
    'stop-strings': 'Custom Stopping Strings',
    'start-reply-with': 'Start Reply With',
    'reasoning-template': 'Reasoning Template',
    'prompt-post-processing': 'Prompt Post-Processing',
    'secret-id': 'Secret',
    'regex-preset': 'Regex Preset',
};

/**
 * All keys that belong to the connection profile schema. Used to strip
 * unknown/legacy fields so profiles can never accumulate mixed state.
 */
const PROFILE_KEYS = new Set([
    'id',
    'mode',
    'name',
    'exclude',
    ...Object.keys(FANCY_NAMES),
]);

/**
 * Values reported by slash commands when the underlying setting is empty.
 * They all describe the same "no configuration" state and must therefore be
 * normalized to an empty string (or removed for fields without empty support).
 */
const EMPTY_SENTINELS = new Set(['', 'none', NONE.toLowerCase()]);

/**
 * @typedef {Object} ConnectionProfile
 * @property {string} id Unique identifier
 * @property {string} mode Mode of the connection profile
 * @property {string} [name] Name of the connection profile
 * @property {string} [api] API
 * @property {string} [preset] Settings Preset
 * @property {string} [model] Model
 * @property {string} [proxy] Proxy Preset
 * @property {string} [instruct] Instruct Template
 * @property {string} [context] Context Template
 * @property {string} [instruct-state] Instruct Mode
 * @property {string} [tokenizer] Tokenizer
 * @property {string} [stop-strings] Custom Stopping Strings
 * @property {string} [start-reply-with] Start Reply With
 * @property {string} [reasoning-template] Reasoning Template
 * @property {string} [prompt-post-processing] Prompt Post-Processing
 * @property {string} [sysprompt] System Prompt Name
 * @property {string} [sysprompt-state] Use System Prompt
 * @property {string} [api-url] Server URL
 * @property {string} [secret-id] Secret ID
 * @property {string} [regex-preset] Regex Preset ID
 * @property {string[]} [exclude] Commands to exclude
 */

/**
 * Coerce a raw command result for a profile field into its stored form.
 *
 * Empty sentinels ('', 'none', '<None>') are treated as an empty
 * configuration: they become '' for fields that can record an empty value
 * (see {@link ALLOW_EMPTY}) and `undefined` (i.e. the key is dropped) for
 * every other field. Non-string values are rejected unless they are
 * nullish/empty, because every connection profile field is persisted as a
 * string.
 * @param {string} key Profile field name
 * @param {any} value Raw value read from a slash command or an imported file
 * @returns {string|undefined} Normalized value, or undefined when the field is absent
 */
export function normalizeFieldValue(key, value) {
    if (value === undefined || value === null) {
        return undefined;
    }

    if (typeof value !== 'string') {
        return undefined;
    }

    const trimmed = value.trim();
    if (EMPTY_SENTINELS.has(trimmed.toLowerCase())) {
        return ALLOW_EMPTY.includes(key) ? '' : undefined;
    }

    return trimmed;
}

/**
 * Normalize a single connection profile in place.
 *
 * Guarantees:
 * - unknown keys are removed (no mixed/legacy fields);
 * - excluded commands have their corresponding values removed;
 * - empty sentinels ('none', '<None>', '') become a real empty string for
 *   ALLOW_EMPTY fields and are removed for the rest;
 * - the exclude list is a de-duplicated array of valid command names.
 * @param {any} raw Candidate profile object
 * @returns {ConnectionProfile|null} A normalized profile or null when the input is unusable
 */
export function normalizeProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return null;
    }

    const source = /** @type {Record<string, any>} */ (raw);
    /** @type {Record<string, any>} */
    const normalized = {};

    for (const key of PROFILE_KEYS) {
        if (!Object.hasOwn(source, key)) {
            continue;
        }

        const value = source[key];
        if (key === 'id' || key === 'mode' || key === 'name') {
            if (typeof value === 'string' && value.trim()) {
                normalized[key] = value.trim();
            }
            continue;
        }

        if (key === 'exclude') {
            if (Array.isArray(value)) {
                normalized.exclude = [...new Set(value.filter(x => typeof x === 'string' && FANCY_NAMES[x]))];
            }
            continue;
        }

        const normalizedValue = normalizeFieldValue(key, value);
        if (normalizedValue !== undefined) {
            normalized[key] = normalizedValue;
        }
    }

    if (!normalized.id || !normalized.mode) {
        return null;
    }

    // Excluded commands must never carry a value, even if the import did.
    if (Array.isArray(normalized.exclude)) {
        for (const excluded of normalized.exclude) {
            delete normalized[excluded];
        }
    }

    return /** @type {ConnectionProfile} */ (normalized);
}

/**
 * Normalize a collection of connection profiles. Invalid entries are dropped
 * and duplicate IDs are collapsed to the first valid occurrence so reloads
 * and imports cannot produce ambiguous state.
 * @param {any} raw Raw profiles array (e.g. from settings or an import file)
 * @returns {ConnectionProfile[]}
 */
export function normalizeProfiles(raw) {
    if (!Array.isArray(raw)) {
        return [];
    }

    const seenIds = new Set();
    /** @type {ConnectionProfile[]} */
    const profiles = [];

    for (const candidate of raw) {
        const profile = normalizeProfile(candidate);
        if (!profile) {
            continue;
        }
        if (seenIds.has(profile.id)) {
            continue;
        }
        seenIds.add(profile.id);
        profiles.push(profile);
    }

    return profiles;
}

/**
 * Decide whether a normalized field value should be sent back to the
 * corresponding slash command when applying a profile. Only real configured
 * values (including preserved empty strings) are applied.
 * @param {string} key Profile field name
 * @param {any} value Stored profile value
 * @returns {boolean}
 */
export function shouldApplyField(key, value) {
    if (value === undefined || value === null) {
        return false;
    }
    if (value === '') {
        return ALLOW_EMPTY.includes(key);
    }
    return typeof value === 'string' && value.length > 0;
}

/**
 * Decide whether a field value read from a slash command should be recorded
 * into a profile. Mirrors {@link shouldApplyField} on the write side.
 * @param {string} key Profile field name
 * @param {any} value Value returned by the slash command
 * @returns {boolean}
 */
export function shouldRecordField(key, value) {
    if (value === undefined || value === null) {
        return false;
    }
    if (value === '') {
        return ALLOW_EMPTY.includes(key);
    }
    return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Remove the values of every command that belongs to the opposite connection
 * mode, plus state fields that are disabled. Called while updating a profile
 * so switching modes can never leave mixed CC/TC fields behind.
 * @param {ConnectionProfile} profile Profile to clean (mutated in place)
 * @param {'cc'|'tc'} mode Active connection mode
 * @returns {ConnectionProfile} The same profile, for chaining
 */
export function cleanUpProfileForMode(profile, mode) {
    const activeCommands = mode === 'cc' ? CC_COMMANDS : TC_COMMANDS;
    const opposingCommands = mode === 'cc' ? TC_COMMANDS : CC_COMMANDS;

    // A disabled '-state' field implies its paired setting is not applied, so
    // the paired value must be removed first (while the state key still tells
    // us which pair to clean up).
    for (const command of activeCommands) {
        if (command.endsWith('-state') && profile[command] === 'false') {
            delete profile[command.replace('-state', '')];
            delete profile[command];
        }
    }

    for (const command of opposingCommands) {
        if (activeCommands.includes(command)) {
            continue;
        }
        delete profile[command];
    }

    return profile;
}

/**
 * Validate a profile name against the existing collection.
 * @param {string} name Candidate name
 * @param {ConnectionProfile[]} profiles Existing profiles
 * @param {string|null} [ignoreId] Profile ID excluded from the duplicate check (renames)
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateProfileName(name, profiles, ignoreId = null) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) {
        return { valid: false, error: 'Name cannot be empty.' };
    }
    if (trimmed === NONE) {
        return { valid: false, error: 'A profile with the same name already exists.' };
    }
    if (profiles.some(p => p.name === trimmed && p.id !== ignoreId)) {
        return { valid: false, error: 'A profile with the same name already exists.' };
    }
    return { valid: true };
}

/**
 * Snapshot a profile for event dispatch / rollback purposes. Only schema keys
 * survive the clone, so snapshots cannot carry mixed fields either.
 * @param {ConnectionProfile} profile
 * @returns {ConnectionProfile}
 */
export function cloneProfile(profile) {
    const normalized = normalizeProfile(profile);
    if (!normalized) {
        throw new Error('Cannot clone an invalid connection profile.');
    }
    return /** @type {ConnectionProfile} */ (structuredClone(normalized));
}
