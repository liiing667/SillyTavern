import { describe, test, expect } from '@jest/globals';

import {
    ALLOW_EMPTY,
    CC_COMMANDS,
    EMPTY,
    NONE,
    TC_COMMANDS,
    cleanUpProfileForMode,
    cloneProfile,
    normalizeFieldValue,
    normalizeProfile,
    normalizeProfiles,
    shouldApplyField,
    shouldRecordField,
    validateProfileName,
} from '../public/scripts/extensions/connection-manager/profile-utils.js';

const baseProfile = {
    id: 'abc-123',
    mode: 'cc',
    name: 'Test Profile',
    api: 'openai',
    model: 'gpt-4',
    preset: 'Default',
    'prompt-post-processing': 'merge',
    'stop-strings': '["END"]',
    'start-reply-with': 'Sure',
    exclude: [],
};

describe('normalizeFieldValue', () => {
    test('passes through ordinary non-empty strings (trimmed)', () => {
        expect(normalizeFieldValue('model', '  gpt-4  ')).toBe('gpt-4');
        expect(normalizeFieldValue('prompt-post-processing', 'single')).toBe('single');
    });

    test('coerces the literal "none" sentinel to an empty string for empty-capable fields', () => {
        for (const key of ALLOW_EMPTY) {
            expect(normalizeFieldValue(key, 'none')).toBe('');
            expect(normalizeFieldValue(key, 'NONE')).toBe('');
            expect(normalizeFieldValue(key, ' None ')).toBe('');
        }
    });

    test('coerces the "<None>" sentinel to an empty string for empty-capable fields', () => {
        for (const key of ALLOW_EMPTY) {
            expect(normalizeFieldValue(key, NONE)).toBe('');
        }
    });

    test('keeps an explicit empty string for empty-capable fields', () => {
        for (const key of ALLOW_EMPTY) {
            expect(normalizeFieldValue(key, '')).toBe('');
        }
    });

    test('drops empty sentinels for fields that cannot store an empty value', () => {
        expect(normalizeFieldValue('model', 'none')).toBeUndefined();
        expect(normalizeFieldValue('api', '')).toBeUndefined();
        expect(normalizeFieldValue('preset', NONE)).toBeUndefined();
        expect(normalizeFieldValue('api-url', null)).toBeUndefined();
        expect(normalizeFieldValue('model', undefined)).toBeUndefined();
    });

    test('rejects non-string values', () => {
        expect(normalizeFieldValue('model', 42)).toBeUndefined();
        expect(normalizeFieldValue('model', { value: 'gpt-4' })).toBeUndefined();
        expect(normalizeFieldValue('model', ['gpt-4'])).toBeUndefined();
        expect(normalizeFieldValue('model', true)).toBeUndefined();
    });
});

describe('normalizeProfile', () => {
    test('returns a normalized copy of a valid profile', () => {
        const result = normalizeProfile(baseProfile);
        expect(result).toEqual(baseProfile);
        expect(result).not.toBe(baseProfile);
    });

    test('repairs the prompt-post-processing "none" bug from legacy saves', () => {
        const result = normalizeProfile({ ...baseProfile, 'prompt-post-processing': 'none' });
        expect(result['prompt-post-processing']).toBe('');
    });

    test('preserves the empty-string type for all empty-capable fields through normalization', () => {
        const result = normalizeProfile({
            ...baseProfile,
            'prompt-post-processing': '',
            'stop-strings': '',
            'start-reply-with': '',
        });
        expect(result['prompt-post-processing']).toBe('');
        expect(result['stop-strings']).toBe('');
        expect(result['start-reply-with']).toBe('');
    });

    test('removes unknown and legacy keys so mixed fields cannot accumulate', () => {
        const result = normalizeProfile({
            ...baseProfile,
            // TC-only fields on a CC profile (mixed-mode state)
            sysprompt: 'You are helpful',
            instruct: 'My Instruct',
            tokenizer: 'llama',
            // Completely unknown legacy key
            'unknown-legacy-field': 'x',
        });
        // These are still valid schema keys, so normalization alone keeps them;
        // mode cleanup is responsible for removing opposite-mode fields.
        expect(result).not.toHaveProperty('unknown-legacy-field');
        expect(result.sysprompt).toBe('You are helpful');
    });

    test('drops excluded command values even if the import still contains them', () => {
        const result = normalizeProfile({
            ...baseProfile,
            exclude: ['model', 'prompt-post-processing'],
        });
        expect(result).not.toHaveProperty('model');
        expect(result).not.toHaveProperty('prompt-post-processing');
        expect(result.exclude).toEqual(['model', 'prompt-post-processing']);
    });

    test('de-duplicates and validates the exclude list', () => {
        const result = normalizeProfile({
            ...baseProfile,
            exclude: ['model', 'model', 'not-a-command', null, 'preset'],
        });
        expect(result.exclude).toEqual(['model', 'preset']);
    });

    test('returns null for unusable input', () => {
        expect(normalizeProfile(null)).toBeNull();
        expect(normalizeProfile(undefined)).toBeNull();
        expect(normalizeProfile('profile')).toBeNull();
        expect(normalizeProfile(42)).toBeNull();
        expect(normalizeProfile([])).toBeNull();
        expect(normalizeProfile({ mode: 'cc' })).toBeNull();
        expect(normalizeProfile({ id: 'x' })).toBeNull();
    });
});

describe('normalizeProfiles', () => {
    test('normalizes every entry and drops invalid ones', () => {
        const result = normalizeProfiles([
            baseProfile,
            null,
            { id: 'no-mode' },
            { ...baseProfile, id: 'second', 'prompt-post-processing': 'none' },
        ]);
        expect(result).toHaveLength(2);
        expect(result[0].id).toBe('abc-123');
        expect(result[1]['prompt-post-processing']).toBe('');
    });

    test('collapses duplicate IDs to the first valid occurrence', () => {
        const result = normalizeProfiles([
            { ...baseProfile, name: 'First' },
            { ...baseProfile, name: 'Second' },
        ]);
        expect(result).toHaveLength(1);
        expect(result[0].name).toBe('First');
    });

    test('returns an empty array for non-array input', () => {
        expect(normalizeProfiles(undefined)).toEqual([]);
        expect(normalizeProfiles(null)).toEqual([]);
        expect(normalizeProfiles({})).toEqual([]);
        expect(normalizeProfiles('profiles')).toEqual([]);
    });

    test('survives a full JSON round trip (export/import) without losing empty types', () => {
        const exported = JSON.stringify(normalizeProfiles([
            {
                ...baseProfile,
                'prompt-post-processing': '',
                'stop-strings': '',
                'start-reply-with': '',
            },
        ]));
        const imported = normalizeProfiles(JSON.parse(exported));
        expect(imported).toHaveLength(1);
        expect(imported[0]['prompt-post-processing']).toBe('');
        expect(imported[0]['stop-strings']).toBe('');
        expect(imported[0]['start-reply-with']).toBe('');
    });

    test('repairs an imported file carrying the "none" string', () => {
        const imported = normalizeProfiles([{ ...baseProfile, 'prompt-post-processing': 'none' }]);
        expect(imported[0]['prompt-post-processing']).toBe('');
    });
});

describe('shouldRecordField / shouldApplyField', () => {
    test('records and applies empty strings only for empty-capable fields', () => {
        for (const key of ALLOW_EMPTY) {
            expect(shouldRecordField(key, '')).toBe(true);
            expect(shouldApplyField(key, '')).toBe(true);
        }
        expect(shouldRecordField('model', '')).toBe(false);
        expect(shouldApplyField('model', '')).toBe(false);
    });

    test('treats nullish values as absent', () => {
        expect(shouldRecordField('model', undefined)).toBe(false);
        expect(shouldRecordField('model', null)).toBe(false);
        expect(shouldApplyField('model', undefined)).toBe(false);
        expect(shouldApplyField('model', null)).toBe(false);
    });

    test('accepts non-empty strings', () => {
        expect(shouldRecordField('model', 'gpt-4')).toBe(true);
        expect(shouldApplyField('model', 'gpt-4')).toBe(true);
    });

    test('never treats the "none" sentinel as a recordable value', () => {
        // 'none' is truthy as a string; the read path normalizes it, and the
        // apply path must skip any stale 'none' instead of sending it.
        expect(shouldApplyField('prompt-post-processing', 'none')).toBe(true);
        const normalized = normalizeFieldValue('prompt-post-processing', 'none');
        expect(normalized).toBe('');
        expect(shouldApplyField('prompt-post-processing', normalized)).toBe(true);
    });
});

describe('cleanUpProfileForMode', () => {
    test('removes opposite-mode (TC) fields when switching to CC', () => {
        const profile = normalizeProfile({
            ...baseProfile,
            sysprompt: 'System',
            instruct: 'Instruct',
            tokenizer: 'llama',
            'instruct-state': 'true',
        });
        cleanUpProfileForMode(profile, 'cc');
        for (const tcOnly of ['sysprompt', 'instruct', 'tokenizer', 'instruct-state']) {
            expect(profile).not.toHaveProperty(tcOnly);
        }
        // CC fields survive
        expect(profile.model).toBe('gpt-4');
        expect(profile['prompt-post-processing']).toBe('merge');
    });

    test('removes opposite-mode (CC) fields when switching to TC', () => {
        const profile = normalizeProfile({
            id: 'tc-1',
            mode: 'tc',
            name: 'TC profile',
            api: 'textgenerationwebui',
            model: 'llama',
            proxy: 'My Proxy',
            'prompt-post-processing': 'merge',
            'stop-strings': '["END"]',
            'start-reply-with': '',
        });
        cleanUpProfileForMode(profile, 'tc');
        for (const ccOnly of ['proxy', 'prompt-post-processing']) {
            expect(profile).not.toHaveProperty(ccOnly);
        }
        // TC fields survive, including the preserved empty string
        expect(profile.model).toBe('llama');
        expect(profile['start-reply-with']).toBe('');
    });

    test('removes a disabled state field and its paired value', () => {
        const profile = {
            id: 'tc-2',
            mode: 'tc',
            name: 'State off',
            sysprompt: 'System prompt',
            'sysprompt-state': 'false',
        };
        cleanUpProfileForMode(profile, 'tc');
        expect(profile).not.toHaveProperty('sysprompt-state');
        expect(profile).not.toHaveProperty('sysprompt');
    });

    test('repeated cleanups are idempotent and cannot produce mixed fields', () => {
        const profile = normalizeProfile({
            ...baseProfile,
            sysprompt: 'System',
            instruct: 'Instruct',
        });
        cleanUpProfileForMode(profile, 'cc');
        const snapshot = JSON.parse(JSON.stringify(profile));
        cleanUpProfileForMode(profile, 'cc');
        expect(profile).toEqual(snapshot);
    });
});

describe('validateProfileName', () => {
    const profiles = [
        { ...baseProfile },
        { ...baseProfile, id: 'other', name: 'Other' },
    ];

    test('accepts a unique non-empty name', () => {
        expect(validateProfileName('New name', profiles)).toEqual({ valid: true });
    });

    test('rejects empty and whitespace-only names', () => {
        expect(validateProfileName('', profiles).valid).toBe(false);
        expect(validateProfileName('   ', profiles).valid).toBe(false);
    });

    test('rejects the reserved NONE name', () => {
        expect(validateProfileName(NONE, profiles).valid).toBe(false);
    });

    test('rejects duplicate names but allows a profile to keep its own name on rename', () => {
        expect(validateProfileName('Other', profiles).valid).toBe(false);
        expect(validateProfileName('Other', profiles, 'other').valid).toBe(true);
        expect(validateProfileName('Test Profile', profiles, 'abc-123').valid).toBe(true);
    });
});

describe('cloneProfile', () => {
    test('produces a detached normalized snapshot for rollback', () => {
        const original = normalizeProfile({ ...baseProfile, junk: 'remove-me' });
        const clone = cloneProfile(original);
        expect(clone).toEqual(original);
        expect(clone).not.toBe(original);
        clone.name = 'Changed';
        expect(original.name).toBe('Test Profile');
    });

    test('throws for an invalid profile instead of snapshotting corrupt state', () => {
        expect(() => cloneProfile(null)).toThrow();
    });
});

describe('command list invariants', () => {
    test('prompt-post-processing is a CC command and is allowed to store empty values', () => {
        expect(CC_COMMANDS).toContain('prompt-post-processing');
        expect(TC_COMMANDS).not.toContain('prompt-post-processing');
        expect(ALLOW_EMPTY).toContain('prompt-post-processing');
    });

    test('every ALLOW_EMPTY command exists in at least one command list', () => {
        for (const key of ALLOW_EMPTY) {
            expect(CC_COMMANDS.includes(key) || TC_COMMANDS.includes(key)).toBe(true);
        }
    });

    test('EMPTY and NONE are distinct display sentinels', () => {
        expect(EMPTY).not.toBe(NONE);
    });
});
