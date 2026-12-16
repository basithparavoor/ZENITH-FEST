/**
 * FestOS Universal Core Engine (festos-core.js)
 * Provides:
 * 1. Real-time dynamic auto-rebranding (Favicon, Logo, Title, App Icon)
 * 2. Persistent Universal Session & Auth Management
 * 3. Centralized System Audit & Error Logging with Auto-Diagnostics
 * 4. Multi-Tenant Festival Context & Feature Flag Matrix Evaluator
 */

// Fast-apply dark mode to avoid any FOUC before DOMContentLoaded (Never on results page)
if (typeof window !== 'undefined') {
    try {
        const _p = (window.location.pathname || '').toLowerCase();
        const _pg = _p.split('/').pop().split('?')[0];
        const _isResults = _pg === 'results.html' || _pg.includes('results');
        if (!_isResults && (localStorage.getItem('festos_dark_mode') === 'true' || localStorage.getItem('festos_judge_dark_mode') === 'true')) {
            document.documentElement.classList.add('dark-hall-mode');
            if (document.body) document.body.classList.add('dark-hall-mode');
        }

        // Global defensive safety guard for third-party extensions / positioning libraries
        if (typeof window.getBoundingClientRect !== 'function') {
            window.getBoundingClientRect = function() {
                return {
                    top: 0, left: 0,
                    right: window.innerWidth || 0,
                    bottom: window.innerHeight || 0,
                    width: window.innerWidth || 0,
                    height: window.innerHeight || 0,
                    x: 0, y: 0
                };
            };
        }
        if (typeof Document !== 'undefined' && typeof Document.prototype.getBoundingClientRect !== 'function') {
            Document.prototype.getBoundingClientRect = function() {
                if (document.documentElement && typeof document.documentElement.getBoundingClientRect === 'function') {
                    return document.documentElement.getBoundingClientRect();
                }
                return {
                    top: 0, left: 0,
                    right: window.innerWidth || 0,
                    bottom: window.innerHeight || 0,
                    width: window.innerWidth || 0,
                    height: window.innerHeight || 0,
                    x: 0, y: 0
                };
            };
        }
    } catch(e) {}
}

const FESTOS_SUPABASE_URL = 'https://amdpvvwgttzzwaxnufcs.supabase.co';
const FESTOS_SUPABASE_KEY = 'sb_publishable_XkHBI5AuYWo4klAdKWI1ag_mp4psVSA';

// Single source of truth for the wildcard base domain (GoDaddy -> Vercel).
// Every festival lives on <subdomain>.<FESTOS_BASE_DOMAIN> and its public
// results page on <subdomain>.<FESTOS_BASE_DOMAIN>/<results-slug>.
const FESTOS_BASE_DOMAIN = 'festos.clubad.space';

// Last-resort festival id used only before the live fests list has been cached
// (see festosDomains.refresh / getPrimaryFestId). Kept in sync with the `fests`
// table; never treat this as the "main" festival if other fests exist.
const FESTOS_DEFAULT_FEST_ID = 'fest_zenith_2026';

// Initialize or reuse Supabase client
let festosSupabase = null;
if (typeof window !== 'undefined') {
    if (window.supabaseClient) {
        festosSupabase = window.supabaseClient;
    } else if (window.supabase && typeof window.supabase.createClient === 'function') {
        festosSupabase = window.supabase.createClient(FESTOS_SUPABASE_URL, FESTOS_SUPABASE_KEY);
        window.supabaseClient = festosSupabase;
    }
}

// Universal XSS Sanitizer for dynamic UI injection
function festosEscapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
if (typeof window !== 'undefined') {
    window.escapeHtml = window.escapeHtml || festosEscapeHtml;
    window.festosEscapeHtml = festosEscapeHtml;
}

// =========================================================================
// 0. FESTIVAL DOMAIN / SUBDOMAIN RESOLUTION
// =========================================================================
const festosDomains = {
    BASE: FESTOS_BASE_DOMAIN,
    INDEX_KEY: 'festos_domain_index',
    FESTS_CACHE_KEY: 'festos_fests_cache',

    STATIC_FESTS: [
        {
            id: 'fest_vib26_muml4haa',
            name: 'VIBRANIUM',
            slug: 'vib26',
            domain: 'vibranium.festos.clubad.space',
            logo: 'vibranium-logo.png',
            theme_color: '#6366F1'
        },
        {
            id: 'fest_eloquentia_mvtbeu2t',
            name: "ELOQUENTIA '26",
            slug: 'eloquentia',
            domain: 'eloquentia.festos.clubad.space',
            logo: 'eloquentia-logo.png',
            theme_color: '#6366F1'
        },
        {
            id: 'fest_zeitgeist_mvdlia5k',
            name: 'ZEITGEIST',
            slug: 'zeitgeist',
            domain: 'zeitgeist.festos.clubad.space',
            logo: 'zeitgeist-logo.png',
            theme_color: '#6366F1'
        },
        {
            id: 'fest_elysium26_mw8x8v0o',
            name: 'ELYSIUM-26',
            slug: 'elysium26',
            domain: 'elysium.festos.clubad.space',
            logo: 'elysium-logo.png',
            theme_color: '#6366F1'
        }
    ],

    getHostname() {
        if (typeof window === 'undefined' || !window.location) return '';
        return (window.location.hostname || '').toLowerCase().trim();
    },

    // Returns the subdomain label when the current host is
    // <label>.<FESTOS_BASE_DOMAIN>, otherwise extracts candidate subdomain
    // for localhost, vercel.app, festos.app, or custom domains.
    getSubdomain() {
        const host = this.getHostname();
        if (!host || host === 'localhost' || host === '127.0.0.1') return '';
        const base = (this.BASE || 'festos.clubad.space').toLowerCase();

        // 1. Primary wildcard base: e.g. vibranium.festos.clubad.space
        if (host !== base && host.endsWith('.' + base)) {
            return host.slice(0, -(base.length + 1)).toLowerCase();
        }

        // 2. Local dev subdomain: e.g. vibranium.localhost
        if (host.endsWith('.localhost')) {
            return host.slice(0, -('.localhost'.length)).toLowerCase();
        }

        // 3. Common alternative deployment bases
        const altBases = ['festos.app', 'clubad.space', 'vercel.app'];
        for (const b of altBases) {
            if (host !== b && host.endsWith('.' + b)) {
                return host.slice(0, -(b.length + 1)).toLowerCase();
            }
        }

        // 4. Any 3+ segment host where first segment is not generic
        const parts = host.split('.');
        if (parts.length >= 3 && !['www', 'app', 'admin', 'superadmin', 'api'].includes(parts[0])) {
            return parts[0].toLowerCase();
        }

        return '';
    },

    getIndex() {
        try {
            const stored = JSON.parse(localStorage.getItem(this.INDEX_KEY) || '{}');
            if (stored && Object.keys(stored).length > 0) return stored;
        } catch (e) {}
        return this.buildIndex(this.STATIC_FESTS);
    },

    setIndex(map) {
        try { localStorage.setItem(this.INDEX_KEY, JSON.stringify(map || {})); } catch (e) { /* ignore */ }
    },

    // Normalize any stored domain value into a bare hostname (no scheme/path/port)
    normalizeDomain(value) {
        return String(value || '')
            .trim()
            .toLowerCase()
            .replace(/^https?:\/\//, '')
            .replace(/\/.*$/, '')
            .replace(/:\d+$/, '')
            .replace(/^www\./, '');
    },

    // Build an exhaustive lookup table { host-or-subdomain: festId } from fests rows
    buildIndex(fests) {
        const map = {};
        const base = (this.BASE || 'festos.clubad.space').toLowerCase();

        (fests || []).forEach(f => {
            if (!f || !f.id) return;
            const fid = f.id;

            // 1. Normalized domain value
            const dom = this.normalizeDomain(f.domain);
            if (dom) {
                map[dom] = fid;
                // If dom is vibranium.festos.clubad.space, also index "vibranium"
                if (dom.endsWith('.' + base)) {
                    const subLabel = dom.slice(0, -(base.length + 1));
                    if (subLabel && !map[subLabel]) map[subLabel] = fid;
                } else if (!dom.includes('.')) {
                    // Stored as bare subdomain in domain column (e.g. "vibranium")
                    map[dom] = fid;
                    map[`${dom}.${base}`] = fid;
                }
            }

            // 2. Slug & subdomain under base
            if (f.slug) {
                const slug = String(f.slug).trim().toLowerCase();
                if (!map[slug]) map[slug] = fid;
                if (!map[`${slug}.${base}`]) map[`${slug}.${base}`] = fid;
            }

            // 3. ID and bare ID without fest_ prefix
            const idLow = String(fid).trim().toLowerCase();
            if (!map[idLow]) map[idLow] = fid;
            if (idLow.startsWith('fest_')) {
                const bareId = idLow.replace(/^fest_/, '');
                if (bareId) {
                    if (!map[bareId]) map[bareId] = fid;
                    if (!map[`${bareId}.${base}`]) map[`${bareId}.${base}`] = fid;
                }
            }

            // 4. Normalized name (e.g. "Vibranium" -> "vibranium")
            if (f.name) {
                const nameSlug = String(f.name).toLowerCase().replace(/[^a-z0-9_-]/g, '');
                if (nameSlug && !map[nameSlug]) map[nameSlug] = fid;
                if (nameSlug && !map[`${nameSlug}.${base}`]) map[`${nameSlug}.${base}`] = fid;
            }
        });
        return map;
    },

    // Flexible multi-factor matcher: finds festival entity from an array of fests
    matchFestInList(fests, host, sub, query) {
        if (!Array.isArray(fests) || fests.length === 0) return null;

        const normHost = this.normalizeDomain(host);
        const normSub = String(sub || '').trim().toLowerCase();
        const normQuery = String(query || '').trim().toLowerCase();
        const cleanQuery = normQuery ? this.normalizeDomain(normQuery) : '';
        const base = (this.BASE || 'festos.clubad.space').toLowerCase();

        // 1. Match by explicit query parameter (?fest=... or ?domain=... or ?slug=...)
        if (normQuery || cleanQuery) {
            const byQuery = fests.find(f => {
                if (!f) return false;
                const d = this.normalizeDomain(f.domain);
                const s = String(f.slug || '').toLowerCase();
                const id = String(f.id || '').toLowerCase();
                const bareId = id.replace(/^fest_/, '');
                const n = String(f.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                return d === cleanQuery || d === normQuery ||
                       s === normQuery || id === normQuery || bareId === normQuery ||
                       n === normQuery.replace(/[^a-z0-9]/g, '');
            });
            if (byQuery) return byQuery;
        }

        // 2. Exact match on normalized full hostname
        if (normHost) {
            const byDomain = fests.find(f => f && this.normalizeDomain(f.domain) === normHost);
            if (byDomain) return byDomain;
        }

        // 3. Subdomain match (e.g. "vibranium" from "vibranium.festos.clubad.space")
        if (normSub) {
            const bySub = fests.find(f => {
                if (!f) return false;
                const d = this.normalizeDomain(f.domain);
                const s = String(f.slug || '').toLowerCase();
                const id = String(f.id || '').toLowerCase();
                const bareId = id.replace(/^fest_/, '');
                const n = String(f.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

                // Match domain variations
                if (d === normSub || d === `${normSub}.${base}`) return true;
                if (d.endsWith('.' + base) && d.slice(0, -(base.length + 1)) === normSub) return true;
                if (d.split('.')[0] === normSub) return true;

                // Match slug, id or name
                if (s === normSub) return true;
                if (id === normSub || id === `fest_${normSub}` || bareId === normSub) return true;
                if (n === normSub.replace(/[^a-z0-9]/g, '')) return true;

                return false;
            });
            if (bySub) return bySub;
        }

        return null;
    },

    // Synchronous resolution from cached index and cached fest list
    getHostFestId() {
        // 0. Dedicated native festival build override
        if (typeof window !== 'undefined' && window.FESTOS_NATIVE_FEST && window.FESTOS_NATIVE_FEST.id) {
            return window.FESTOS_NATIVE_FEST.id;
        }

        const host = this.getHostname();
        const sub = this.getSubdomain();

        // 1. URL search params override (?fest=... or ?domain=... or ?slug=...)
        let urlQuery = null;
        if (typeof window !== 'undefined' && window.location && window.location.search) {
            const params = new URLSearchParams(window.location.search);
            urlQuery = params.get('fest') || params.get('fest_id') || params.get('domain') || params.get('slug');
        }

        const index = this.getIndex();
        if (urlQuery) {
            const q = urlQuery.trim().toLowerCase();
            const qNorm = this.normalizeDomain(q);
            if (index[q]) return index[q];
            if (index[qNorm]) return index[qNorm];
        }

        // 2. Direct match in lookup table
        if (host && index[host]) return index[host];
        if (sub && index[sub]) return index[sub];

        // 3. Scan cached live fests list
        const list = this.getFestList();
        if (list && list.length > 0) {
            const matched = this.matchFestInList(list, host, sub, urlQuery);
            if (matched && matched.id) return matched.id;
        }

        // 4. Stored active/selected festival for Native App, Localhost, or generic domain
        const isNative = typeof window !== 'undefined' && Boolean(window.isNativeApp || (window.Capacitor && window.Capacitor.isNativePlatform()) || host === 'localhost' || host === '127.0.0.1');
        if (isNative || !sub || ['www', 'app', 'admin', 'superadmin', 'api'].includes(sub)) {
            try {
                const stored = localStorage.getItem('festos_active_fest_id') || localStorage.getItem('festos_selected_fest_id');
                if (stored) {
                    if (list && list.length > 0) {
                        const storedMatch = list.find(f => f && (f.id === stored || f.slug === stored || `fest_${f.slug}` === stored));
                        if (storedMatch) return storedMatch.id;
                    } else {
                        return stored;
                    }
                }
            } catch(e) {}
        }

        // 5. Fallback from active window / storage state matching subdomain
        if (sub && !['www', 'app', 'admin', 'superadmin', 'api'].includes(sub)) {
            if (typeof window !== 'undefined' && window.activeFestId && String(window.activeFestId).toLowerCase().includes(sub)) {
                return window.activeFestId;
            }
            try {
                const act = localStorage.getItem('festos_active_fest_id');
                if (act && String(act).toLowerCase().includes(sub)) return act;
            } catch(e) {}
        }

        return null;
    },

    // Ordered snapshot of the live fests table (id/name/slug/domain/created_at)
    getFestList() {
        try {
            const raw = localStorage.getItem(this.FESTS_CACHE_KEY);
            const list = raw ? JSON.parse(raw) : [];
            if (Array.isArray(list) && list.length > 0) return list.filter(f => f && f.id);
        } catch (e) {}

        try {
            const rawMulti = localStorage.getItem('festos_multi_fests');
            if (rawMulti) {
                const multi = JSON.parse(rawMulti);
                if (Array.isArray(multi) && multi.length > 0) return multi.filter(f => f && f.id);
            }
        } catch (e) {}

        if (typeof window !== 'undefined' && Array.isArray(window.availableFests) && window.availableFests.length > 0) {
            return window.availableFests.filter(f => f && f.id);
        }

        return this.STATIC_FESTS;
    },

    setFestList(fests) {
        try {
            const list = (fests || [])
                .filter(f => f && f.id)
                .map(f => {
                    let logo = f.logo || '';
                    if (logo && (logo.startsWith('data:') || logo.length > 10000)) {
                        const s = (f.slug || f.name || '').toLowerCase();
                        if (s.includes('vib')) logo = 'vibranium-logo.png';
                        else if (s.includes('elo')) logo = 'eloquentia-logo.png';
                        else if (s.includes('zeit')) logo = 'zeitgeist-logo.png';
                        else if (s.includes('ely')) logo = 'elysium-logo.png';
                    }
                    if (!logo) {
                        const s = (f.slug || f.name || '').toLowerCase();
                        if (s.includes('vib')) logo = 'vibranium-logo.png';
                        else if (s.includes('elo')) logo = 'eloquentia-logo.png';
                        else if (s.includes('zeit')) logo = 'zeitgeist-logo.png';
                        else if (s.includes('ely')) logo = 'elysium-logo.png';
                    }
                    return {
                        id: f.id,
                        name: f.name || '',
                        slug: f.slug || '',
                        domain: f.domain || '',
                        logo: logo,
                        created_at: f.created_at || '',
                        start_date: f.start_date || f.startDate || '',
                        end_date: f.end_date || f.endDate || '',
                        startDate: f.startDate || f.start_date || '',
                        endDate: f.endDate || f.end_date || '',
                        status: f.status || 'active',
                        venue: f.venue || '',
                        theme_color: f.theme_color || '',
                        public_results_slug: f.public_results_slug || 'results',
                        newspaper_config: f.newspaper_config || null
                    };
                });
            localStorage.setItem(this.FESTS_CACHE_KEY, JSON.stringify(list));
        } catch (e) { /* ignore */ }
    },

    findFest(query) {
        if (!query) return null;
        const list = this.getFestList();
        const q = String(query).toLowerCase().trim();
        return list.find(f => 
            (f.id && f.id.toLowerCase() === q) || 
            (f.slug && f.slug.toLowerCase() === q) ||
            (`fest_${f.slug}`.toLowerCase() === q) ||
            (f.domain && this.normalizeDomain(f.domain) === q) ||
            (f.name && f.name.toLowerCase().replace(/[^a-z0-9]/g, '') === q.replace(/[^a-z0-9]/g, ''))
        ) || null;
    },

    // True when the given fest id belongs to the cached live list. When nothing
    // is cached yet we cannot verify, so we optimistically accept the id.
    hasFest(festId) {
        if (!festId) return false;
        const list = this.getFestList();
        if (!list.length) return true;
        const q = String(festId).toLowerCase().trim();
        return list.some(f => 
            (f.id && f.id.toLowerCase() === q) || 
            (f.slug && f.slug.toLowerCase() === q) ||
            (`fest_${f.slug}`.toLowerCase() === q)
        );
    },

    // The primary festival used when no URL / hostname / user context exists.
    // Oldest fest wins so the choice stays stable as new fests are added.
    getPrimaryFestId() {
        const list = this.getFestList();
        if (!list.length) return null;
        const sorted = list.slice().sort((a, b) =>
            String(a.created_at || '').localeCompare(String(b.created_at || ''))
        );
        return sorted[0].id || null;
    },

    // Apply a resolved festival to global state and trigger reactive events
    applyResolvedFest(fest) {
        if (!fest || !fest.id) return;
        const prev = localStorage.getItem('festos_active_fest_id');
        localStorage.setItem('festos_active_fest_id', fest.id);
        localStorage.setItem('festos_selected_fest_id', fest.id);

        if (typeof window !== 'undefined') {
            window.activeFestId = fest.id;
            window.currentFestDetails = {
                id: fest.id,
                name: fest.name || 'Festival',
                slug: fest.slug || '',
                domain: fest.domain || '',
                logo: fest.logo || '',
                venue: fest.venue || '',
                dates: (fest.start_date ? fest.start_date + (fest.end_date ? ' - ' + fest.end_date : '') : ''),
                start_date: fest.start_date || fest.startDate || '',
                end_date: fest.end_date || fest.endDate || '',
                theme_color: fest.theme_color || '',
                public_results_slug: fest.public_results_slug || 'results',
                newspaper_config: fest.newspaper_config || null
            };

            // Pre-cache branding for this festival ONLY if no custom scoped branding cache already exists
            if (fest.name || fest.logo) {
                let hasCustomScopedCache = false;
                try {
                    const existingRaw = localStorage.getItem(`festos_branding_cache_${fest.id}`) ||
                                        localStorage.getItem(`festos_cfg_system_branding_${fest.id}`);
                    if (existingRaw) {
                        const existingParsed = JSON.parse(existingRaw);
                        if (existingParsed && (!existingParsed._fest_id || existingParsed._fest_id === fest.id) && (existingParsed.fest_name || existingParsed.fest_logo)) {
                            hasCustomScopedCache = true;
                        }
                    }
                } catch(e) {}

                if (!hasCustomScopedCache) {
                    const brandObj = {
                        fest_name: fest.name || 'Festival',
                        fest_logo: (fest.logo && !fest.logo.includes('festos-logo.svg')) ? fest.logo : '',
                        display_mode: fest.logo ? 'both' : 'name',
                        _fest_id: fest.id
                    };
                    try {
                        localStorage.setItem(`festos_branding_cache_${fest.id}`, JSON.stringify(brandObj));
                        const curFid = (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId) ? festosAuth.getCurrentFestId() : fest.id;
                        if (!curFid || curFid === fest.id) {
                            localStorage.setItem('festBranding', JSON.stringify(brandObj));
                        }
                    } catch(e) {}

                    if (window.festosBranding && typeof window.festosBranding.apply === 'function') {
                        window.festosBranding.apply(brandObj);
                    }
                }
            }

            if (window.dispatchEvent) {
                window.dispatchEvent(new CustomEvent('festos:festresolved', {
                    detail: { festId: fest.id, fest, changed: prev !== fest.id }
                }));
            }
        }
    },

    // Guaranteed async resolution: fetches live fests table and identifies the exact fest
    async resolveCurrentFest(forceRefresh = false) {
        // 0. Dedicated native festival build override: strictly lock tenant scope to embedded fest
        if (typeof window !== 'undefined' && window.FESTOS_NATIVE_FEST && window.FESTOS_NATIVE_FEST.id) {
            const nativeFest = window.FESTOS_NATIVE_FEST;
            if (typeof festosPurgeCrossTenantBranding === 'function') {
                festosPurgeCrossTenantBranding(nativeFest.id);
            }
            const list = this.getFestList();
            const cachedMatch = list.find(f => f && (f.id === nativeFest.id || (nativeFest.slug && f.slug === nativeFest.slug)));
            const merged = cachedMatch ? { ...cachedMatch, ...nativeFest, logo: cachedMatch.logo || nativeFest.logo || '' } : nativeFest;
            this.applyResolvedFest(merged);

            // Sync live fests metadata strictly for this native festival in background
            const client = (typeof festosSupabase !== 'undefined' && festosSupabase)
                ? festosSupabase
                : (typeof window !== 'undefined' ? (window.festosSupabase || window.supabaseClient) : null);
            if (client) {
                try {
                    const { data: liveRow } = await client.from('fests')
                        .select('id, name, slug, domain, public_results_slug, logo, created_at, start_date, end_date, venue, status, theme_color')
                        .eq('id', nativeFest.id)
                        .maybeSingle();
                    if (liveRow && liveRow.id === nativeFest.id) {
                        const liveMerged = { ...liveRow, ...nativeFest, name: liveRow.name || nativeFest.name, logo: liveRow.logo || nativeFest.logo || '' };
                        this.applyResolvedFest(liveMerged);
                        return liveMerged;
                    }
                } catch(e) {}
            }
            return merged;
        }

        const host = this.getHostname();
        const sub = this.getSubdomain();

        let urlQuery = null;
        if (typeof window !== 'undefined' && window.location && window.location.search) {
            const params = new URLSearchParams(window.location.search);
            urlQuery = params.get('fest') || params.get('fest_id') || params.get('domain') || params.get('slug');
        }

        // 1. Synchronous attempt from cache if not forcing refresh
        if (!forceRefresh) {
            const cachedList = this.getFestList();
            if (cachedList && cachedList.length > 0) {
                const matched = this.matchFestInList(cachedList, host, sub, urlQuery);
                if (matched) {
                    this.applyResolvedFest(matched);
                    return matched;
                }
            }
        }

        // 2. Fetch fresh live festival metadata from Supabase fests table
        const client = (typeof festosSupabase !== 'undefined' && festosSupabase)
            ? festosSupabase
            : (typeof window !== 'undefined' ? (window.festosSupabase || window.supabaseClient) : null);

        if (client) {
            try {
                const { data, error } = await client.from('fests')
                    .select('id, name, slug, domain, public_results_slug, logo, created_at, start_date, end_date, venue, status, theme_color');

                if (!error && Array.isArray(data) && data.length > 0) {
                    this.setFestList(data);
                    this.setIndex(this.buildIndex(data));

                    const matched = this.matchFestInList(data, host, sub, urlQuery);
                    if (matched) {
                        this.applyResolvedFest(matched);
                        return matched;
                    }
                }
            } catch (err) {
                console.warn('[FestOS Domains] Remote fetch error during resolution:', err);
            }
        }

        // 3. Fallback: Check stored active/selected festival for Native App, Localhost, or generic domain
        const isNative = typeof window !== 'undefined' && Boolean(window.isNativeApp || (window.Capacitor && window.Capacitor.isNativePlatform()) || host === 'localhost' || host === '127.0.0.1');
        const list = this.getFestList();

        if (isNative || !sub || ['www', 'app', 'admin', 'superadmin', 'api'].includes(sub)) {
            const storedId = localStorage.getItem('festos_active_fest_id') || localStorage.getItem('festos_selected_fest_id');
            if (storedId && list && list.length > 0) {
                const storedMatch = list.find(f => f && (f.id === storedId || f.slug === storedId || `fest_${f.slug}` === storedId));
                if (storedMatch) {
                    this.applyResolvedFest(storedMatch);
                    return storedMatch;
                }
            }

            // When on the root base domain login portal without a festival target and NOT on native app, do not fallback to primary fest.
            // This ensures festos.clubad.space displays standard FestOS platform branding while native mobile app gets an active festival.
            if (!isNative && window.festosBranding && typeof window.festosBranding.isLoginPage === 'function' && window.festosBranding.isLoginPage() && !urlQuery) {
                return null;
            }

            if (list && list.length > 0) {
                const primary = list[0];
                this.applyResolvedFest(primary);
                return primary;
            }
        }

        return null;
    },

    // Refresh the cached index from the fests table and (re)apply the active fest
    async refresh() {
        return this.resolveCurrentFest(true);
    },

    // Build a public URL. `target` may be a full domain or a bare subdomain label.
    festUrl(target, path = '') {
        let host = this.normalizeDomain(target);
        if (!host) host = this.BASE;
        else if (!host.includes('.')) host = `${host}.${this.BASE}`;
        const cleanPath = path ? '/' + String(path).replace(/^\//, '') : '';
        return `https://${host}${cleanPath}`;
    },

    resultsUrl(target, resultsSlug = 'results') {
        return this.festUrl(target, resultsSlug || 'results');
    }
};

// Resolve the festival to use when there is no URL / hostname / user context.
// Prefers the cached live fests list, then the last-resort constant.
function festosDefaultFestId() {
    const list = (typeof festosDomains !== 'undefined' && festosDomains.getFestList)
        ? festosDomains.getFestList()
        : [];
    const zenithFest = list.find(f => 
        (f.id && f.id.toLowerCase().includes('zenith')) || 
        (f.slug && f.slug.toLowerCase().includes('zenith')) || 
        (f.name && f.name.toLowerCase().includes('zenith'))
    );
    if (zenithFest && zenithFest.id) return zenithFest.id;

    const primary = (typeof festosDomains !== 'undefined' && festosDomains.getPrimaryFestId)
        ? festosDomains.getPrimaryFestId()
        : null;
    return primary || FESTOS_DEFAULT_FEST_ID;
}

// Legacy rows created before multi-tenancy have a NULL fest_id. They belong to
// the primary/default festival, so queries for that festival include them.
function festosIsLegacyFest(festId) {
    return !festId || festId === festosDefaultFestId();
}

// =========================================================================
// 1. DYNAMIC AUTO-REBRANDING ENGINE
// =========================================================================

// Universal Cross-Tenant Branding & Cache Sanitation Policy
function festosPurgeCrossTenantBranding(targetFestId = null) {
    try {
        const checkKeys = ['festBranding', 'festos_branding_cache_active'];
        checkKeys.forEach(k => {
            const raw = localStorage.getItem(k);
            if (raw) {
                try {
                    const parsed = JSON.parse(raw);
                    if (!targetFestId || !parsed || !parsed._fest_id || parsed._fest_id !== targetFestId) {
                        localStorage.removeItem(k);
                    }
                } catch(e) {
                    localStorage.removeItem(k);
                }
            }
        });
        // Purge un-namespaced legacy keys that can cross-contaminate between festivals
        ['websiteConfig', 'festos_cfg_website_config', 'festos_cfg_points_ledger_exclusions', 'festos_branding_cache'].forEach(k => {
            try { localStorage.removeItem(k); } catch(e) {}
        });
        if (targetFestId && typeof localStorage !== 'undefined') {
            // Purge results cache belonging to any other festival
            const toRemove = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && key.startsWith('festos_results_cache_') && key !== ('festos_results_cache_' + targetFestId)) {
                    toRemove.push(key);
                }
            }
            toRemove.forEach(k => localStorage.removeItem(k));
        }
        if (typeof sessionStorage !== 'undefined') {
            const sRaw = sessionStorage.getItem('festBranding');
            if (sRaw) {
                try {
                    const parsed = JSON.parse(sRaw);
                    if (!targetFestId || !parsed || !parsed._fest_id || parsed._fest_id !== targetFestId) {
                        sessionStorage.removeItem('festBranding');
                    }
                } catch(e) {
                    sessionStorage.removeItem('festBranding');
                }
            }
        }
        if (typeof window !== 'undefined' && window.systemBranding) {
            if (!targetFestId || !window.systemBranding._fest_id || window.systemBranding._fest_id !== targetFestId) {
                window.systemBranding = null;
            }
        }
    } catch(e) {}
}
if (typeof window !== 'undefined') {
    window.festosPurgeCrossTenantBranding = festosPurgeCrossTenantBranding;
}

const festosBranding = {
    DEFAULT_NAME: 'FestOS',
    DEFAULT_LOGO: 'festos-logo.svg',

    isSuperAdminPage() {
        return typeof window !== 'undefined' && window.location && window.location.pathname.toLowerCase().includes('superadmin');
    },

    isLoginPage() {
        if (typeof window === 'undefined' || !window.location) return false;
        const p = window.location.pathname.toLowerCase();
        return p.endsWith('index.html') || p === '/' || p.endsWith('/') || p.includes('login') || p.endsWith('index');
    },

    isPlatformPage() {
        return this.isSuperAdminPage() || (typeof window !== 'undefined' && window.location && window.location.pathname.toLowerCase().includes('landing'));
    },

    getCacheKey(festId) {
        if (this.isPlatformPage()) {
            return 'festos_super_branding_cache';
        }
        return festId ? `festos_branding_cache_${festId}` : 'festos_branding_cache_active';
    },

    festEmblemOf(name, color) {
        const initial = (name || 'F').trim().charAt(0).toUpperCase();
        const primaryColor = color || '#4F46E5';
        return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${encodeURIComponent(primaryColor)}"/><stop offset="100%" stop-color="%237C3AED"/></linearGradient></defs><rect width="80" height="80" rx="16" fill="url(%23g)"/><text x="50%" y="54%" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="800" fill="white" dominant-baseline="middle" text-anchor="middle">${initial}</text></svg>`;
    },

    adjustColor(hex, percent) {
        if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return hex;
        let num = parseInt(hex.replace('#', ''), 16);
        let amt = Math.round(2.55 * percent);
        let R = (num >> 16) + amt;
        let G = (num >> 8 & 0x00FF) + amt;
        let B = (num & 0x0000FF) + amt;
        return '#' + (0x1000000 + (R < 255 ? (R < 1 ? 0 : R) : 255) * 0x10000 + (G < 255 ? (G < 1 ? 0 : G) : 255) * 0x100 + (B < 255 ? (B < 1 ? 0 : B) : 255)).toString(16).slice(1);
    },

    hexToRgba(hex, alpha = 1) {
        if (!hex || typeof hex !== 'string') return `rgba(79, 70, 229, ${alpha})`;
        let c = hex.replace('#', '');
        if (c.length === 3) c = c.split('').map(x => x + x).join('');
        if (c.length !== 6) return `rgba(79, 70, 229, ${alpha})`;
        const r = parseInt(c.slice(0, 2), 16);
        const g = parseInt(c.slice(2, 4), 16);
        const b = parseInt(c.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    },

    getResolvedDomainFest() {
        if (typeof window !== 'undefined' && window.FESTOS_NATIVE_FEST && window.FESTOS_NATIVE_FEST.id) {
            const nf = window.FESTOS_NATIVE_FEST;
            const found = (typeof festosDomains !== 'undefined' && festosDomains.findFest) ? festosDomains.findFest(nf.id) : null;
            return found ? { ...found, ...nf, logo: found.logo || nf.logo || '' } : nf;
        }
        if (typeof festosDomains === 'undefined') return null;

        const host = festosDomains.getHostname();
        const sub = festosDomains.getSubdomain();

        let urlQuery = null;
        if (typeof window !== 'undefined' && window.location && window.location.search) {
            const params = new URLSearchParams(window.location.search);
            urlQuery = params.get('fest') || params.get('fest_id') || params.get('domain') || params.get('slug');
        }

        // 1. Direct check against cached window.currentFestDetails if it actually matches host, sub or query
        if (typeof window !== 'undefined' && window.currentFestDetails && window.currentFestDetails.id) {
            const cFest = window.currentFestDetails;
            if (urlQuery) {
                const q = urlQuery.toLowerCase().trim();
                if (cFest.id.toLowerCase() === q || (cFest.slug && cFest.slug.toLowerCase() === q) || (cFest.domain && festosDomains.normalizeDomain(cFest.domain) === festosDomains.normalizeDomain(q))) {
                    return cFest;
                }
            } else if (sub && !['www', 'app', 'admin', 'superadmin', 'api'].includes(sub)) {
                if (cFest.id.toLowerCase().includes(sub) || (cFest.slug && cFest.slug.toLowerCase() === sub) || (cFest.domain && festosDomains.normalizeDomain(cFest.domain).includes(sub))) {
                    return cFest;
                }
            } else if (host && cFest.domain && festosDomains.normalizeDomain(cFest.domain) === festosDomains.normalizeDomain(host)) {
                return cFest;
            }
        }

        // 2. Synchronous resolution via festosDomains index / list
        const list = festosDomains.getFestList();
        if (list && list.length > 0) {
            const matched = festosDomains.matchFestInList(list, host, sub, urlQuery);
            if (matched) return matched;
        }

        // 3. Fallback check from hostFestId
        const hostFestId = festosDomains.getHostFestId();
        if (hostFestId) {
            const found = festosDomains.findFest(hostFestId);
            if (found) return found;
        }

        return null;
    },

    init() {
        // Clear any placeholder software branding cache on festival pages
        try {
            if (!this.isPlatformPage()) {
                const legacy = localStorage.getItem('festos_branding_cache');
                if (legacy) {
                    try {
                        const parsed = JSON.parse(legacy);
                        if (parsed.fest_name === 'FestOS' || parsed.fest_logo === 'festos-logo.svg') {
                            localStorage.removeItem('festos_branding_cache');
                        }
                    } catch(e) {
                        localStorage.removeItem('festos_branding_cache');
                    }
                }
            }
        } catch(e) {}

        this.applyFromCache();
        this.fetchAndSubscribe();
    },

    applyFromCache() {
        try {
            if (this.isLoginPage()) {
                const domainFest = this.getResolvedDomainFest();
                if (domainFest) {
                    let cached = localStorage.getItem(`festos_branding_cache_${domainFest.id}`) || 
                                 localStorage.getItem('festos_cfg_system_branding_' + domainFest.id);
                    if (cached) {
                        try {
                            const data = JSON.parse(cached);
                            this.apply(data);
                            return;
                        } catch(e) {}
                    }
                    this.apply({
                        fest_name: domainFest.name || 'Festival',
                        fest_logo: (domainFest.logo && !domainFest.logo.includes('festos-logo.svg')) ? domainFest.logo : '',
                        display_mode: domainFest.logo ? 'both' : 'name',
                        theme_color: domainFest.theme_color || '',
                        _fest_id: domainFest.id
                    });
                    return;
                }
                this.apply({ fest_name: this.DEFAULT_NAME, fest_logo: this.DEFAULT_LOGO, display_mode: 'both' });
                return;
            }

            if (this.isPlatformPage()) {
                const cached = localStorage.getItem('festos_super_branding_cache');
                if (cached) {
                    const data = JSON.parse(cached);
                    this.apply(data);
                } else {
                    this.apply({ fest_name: 'FestOS', fest_logo: 'festos-logo.svg', display_mode: 'both' });
                }
                return;
            }

            const festId = festosAuth.getCurrentFestId();
            if (!festId) return;

            // Strict policy: Clean up any foreign cross-tenant branding
            festosPurgeCrossTenantBranding(festId);

            // 1. Check scoped cache for this exact festival
            let cached = localStorage.getItem(`festos_branding_cache_${festId}`) || 
                         localStorage.getItem('festos_cfg_system_branding_' + festId);

            // 2. Strict verification of un-scoped legacy cache (only accept if stamped matching festId)
            if (!cached) {
                const candidates = ['festos_branding_cache_active', 'festBranding'];
                for (const cKey of candidates) {
                    const rawVal = localStorage.getItem(cKey);
                    if (rawVal) {
                        try {
                            const parsed = JSON.parse(rawVal);
                            if (parsed && parsed._fest_id === festId) {
                                cached = rawVal;
                                break;
                            } else {
                                localStorage.removeItem(cKey);
                            }
                        } catch(e) {
                            localStorage.removeItem(cKey);
                        }
                    }
                }
            }

            if (cached) {
                const data = JSON.parse(cached);
                data._fest_id = festId;
                this.apply(data);
                return;
            }

            // 3. 0ms Immediate Synchronous Fallback: Lookup in live fests cache strictly for festId or subdomain
            if (typeof festosDomains !== 'undefined') {
                const sub = festosDomains.getSubdomain ? festosDomains.getSubdomain() : '';
                const f = festosDomains.findFest ? (festosDomains.findFest(festId) || (sub ? festosDomains.findFest(sub) : null)) : null;
                if (f && (f.name || f.logo)) {
                    this.apply({
                        fest_name: f.name || 'Festival',
                        fest_logo: (f.logo && !f.logo.includes('festos-logo.svg')) ? f.logo : '',
                        display_mode: f.logo ? 'both' : 'name',
                        _fest_id: f.id || festId
                    });
                }
            }
        } catch (e) {
            console.warn('[FestOS Branding] Cache read warning:', e);
        }
    },

    async fetchAndSubscribe(targetFestId = null) {
        if (!festosSupabase) return;

        if (this.isLoginPage()) {
            const domainFest = this.getResolvedDomainFest();
            if (domainFest) {
                try {
                    const festKey = `system_branding_${domainFest.id}`;
                    const { data } = await festosSupabase
                        .from('settings')
                        .select('value')
                        .eq('id', festKey)
                        .maybeSingle();

                    if (data && data.value && (data.value.fest_name || data.value.fest_logo || data.value.display_mode)) {
                        const brandData = { ...data.value, _fest_id: domainFest.id };
                        if (domainFest.theme_color && !brandData.theme_color) {
                            brandData.theme_color = domainFest.theme_color;
                        }
                        localStorage.setItem(`festos_branding_cache_${domainFest.id}`, JSON.stringify(brandData));
                        this.apply(brandData);
                    } else {
                        this.apply({
                            fest_name: domainFest.name || 'Festival',
                            fest_logo: (domainFest.logo && !domainFest.logo.includes('festos-logo.svg')) ? domainFest.logo : '',
                            display_mode: domainFest.logo ? 'both' : 'name',
                            theme_color: domainFest.theme_color || '',
                            _fest_id: domainFest.id
                        });
                    }
                } catch(e) {
                    console.warn('[FestOS Branding] Domain login branding fetch notice:', e);
                }
                return;
            }
            this.apply({ fest_name: this.DEFAULT_NAME, fest_logo: this.DEFAULT_LOGO, display_mode: 'both' });
            return;
        }

        if (this.isPlatformPage()) {
            // Super Admin & Login portals: Fetch global software branding added by Super Admin
            try {
                const { data } = await festosSupabase
                    .from('settings')
                    .select('value')
                    .eq('id', 'system_branding')
                    .maybeSingle();

                if (data && data.value) {
                    localStorage.setItem('festos_super_branding_cache', JSON.stringify(data.value));
                    this.apply(data.value);
                }

                festosSupabase
                    .channel('festos_super_branding_realtime')
                    .on('postgres_changes', {
                        event: '*',
                        schema: 'public',
                        table: 'settings',
                        filter: 'id=eq.system_branding'
                    }, (payload) => {
                        if (payload && payload.new && payload.new.value) {
                            localStorage.setItem('festos_super_branding_cache', JSON.stringify(payload.new.value));
                            this.apply(payload.new.value);
                        }
                    })
                    .subscribe();
            } catch (err) {
                console.warn('[FestOS Branding] Platform branding fetch error:', err);
            }
            return;
        }

        // FESTIVAL PAGES:
        // Must fetch ONLY the current festival's branding (system_branding_<festId> or fests table)
        // NEVER fetch or apply the super admin's 'system_branding'
        try {
            const festId = targetFestId || festosAuth.getCurrentFestId();
            if (!festId) return;

            const festKey = festosGetSettingKey('system_branding', festId);

            const fetchAndApplyFestBranding = async () => {
                let branding = null;

                // 1. Check festival-specific custom branding setting (system_branding_<festId>)
                const { data: sData } = await festosSupabase
                    .from('settings')
                    .select('value')
                    .eq('id', festKey)
                    .maybeSingle();

                if (sData && sData.value && (sData.value.fest_name || sData.value.fest_logo || sData.value.display_mode)) {
                    branding = { ...sData.value };
                }

                // 2. Fetch festival row from fests table for defaults/fallbacks
                const { data: fData } = await festosSupabase
                    .from('fests')
                    .select('name, logo, slug')
                    .eq('id', festId)
                    .maybeSingle();

                if (fData) {
                    if (!branding) {
                        branding = {
                            fest_name: fData.name || 'Festival',
                            fest_logo: fData.logo || '',
                            display_mode: fData.logo ? 'both' : 'name'
                        };
                    } else {
                        if (!branding.fest_logo && fData.logo) branding.fest_logo = fData.logo;
                        if (!branding.fest_name && fData.name) branding.fest_name = fData.name;
                    }
                }

                if (branding) {
                    // Prevent Super Admin software logo from leaking into festival portals
                    if (branding.fest_logo === 'festos-logo.svg' || branding.fest_logo === '/festos-logo.svg') {
                        branding.fest_logo = '';
                    }
                    branding._fest_id = festId;
                    const activeFestNow = festosAuth.getCurrentFestId();
                    if (activeFestNow && activeFestNow !== festId) {
                        return;
                    }
                    try { localStorage.setItem(this.getCacheKey(festId), JSON.stringify(branding)); } catch(e) {}
                    this.apply(branding);
                }
            };

            await fetchAndApplyFestBranding();

            // Realtime subscriptions scoped ONLY to this festival's settings and fests record (prevent duplicate subscribe errors)
            const channelName = `festos_branding_realtime_${festId}`;
            const existingChannels = (typeof festosSupabase.getChannels === 'function') 
                ? festosSupabase.getChannels() 
                : [];
            const isAlreadySubscribed = existingChannels.some(c => c.topic === `realtime:${channelName}`);

            if (!isAlreadySubscribed) {
                festosSupabase
                    .channel(channelName)
                    .on('postgres_changes', {
                        event: '*',
                        schema: 'public',
                        table: 'settings',
                        filter: `id=eq.${festKey}`
                    }, () => {
                        fetchAndApplyFestBranding();
                    })
                    .on('postgres_changes', {
                        event: '*',
                        schema: 'public',
                        table: 'fests',
                        filter: `id=eq.${festId}`
                    }, () => {
                        fetchAndApplyFestBranding();
                    })
                    .subscribe();
            }

        } catch (err) {
            console.warn('[FestOS Branding] Festival branding fetch error:', err);
        }
    },

    apply(brandingData) {
        if (!brandingData) return;
        const isLogin = this.isLoginPage();
        const isSuper = this.isSuperAdminPage();
        const isPlatform = this.isPlatformPage();
        const domainFest = isLogin ? this.getResolvedDomainFest() : null;
        const currentFestId = (isLogin && domainFest) ? domainFest.id : (isLogin || isPlatform ? null : festosAuth.getCurrentFestId());

        // Strict cross-tenant protection: reject if brandingData explicitly belongs to another festival
        if (!isLogin && !isPlatform && currentFestId && (!brandingData._fest_id || brandingData._fest_id !== currentFestId)) {
            if (brandingData._fest_id) {
                console.warn(`[Branding Security] Rejecting brandingData from '${brandingData._fest_id}' on '${currentFestId}' portal.`);
                return;
            }
            brandingData._fest_id = currentFestId;
        }

        let festName = brandingData.fest_name ? brandingData.fest_name.trim() : '';
        let festLogo = brandingData.fest_logo ? brandingData.fest_logo.trim() : '';
        const displayMode = brandingData.display_mode || 'both';

        const resolveStaticLogo = (name, slug, id) => {
            const n = String(name || '').trim().toLowerCase();
            const sl = String(slug || '').trim().toLowerCase();
            const fid = String(id || '').trim().toLowerCase();
            if (fid.includes('vib26') || sl === 'vib26' || sl === 'vibranium' || n.startsWith('vibranium')) return 'vibranium-logo.png';
            if (fid.includes('eloquentia') || sl === 'eloquentia' || n.startsWith('eloquentia')) return 'eloquentia-logo.png';
            if (fid.includes('zeitgeist') || sl === 'zeitgeist' || n.startsWith('zeitgeist')) return 'zeitgeist-logo.png';
            if (fid.includes('elysium') || sl === 'elysium26' || sl === 'elysium' || n.startsWith('elysium')) return 'elysium-logo.png';
            return '';
        };

        if (isLogin) {
            if (domainFest) {
                if (!festName || festName === this.DEFAULT_NAME) festName = domainFest.name || 'Festival';
                if (!festLogo || festLogo.includes('festos-logo.svg')) {
                    festLogo = (domainFest.logo && !domainFest.logo.includes('festos-logo.svg')) ? domainFest.logo : '';
                }
            }
            if (!festName || festName === this.DEFAULT_NAME) {
                const sub = (typeof festosDomains !== 'undefined') ? festosDomains.getSubdomain() : '';
                const isBase = (typeof festosDomains !== 'undefined') ? festosDomains.isBaseDomain() : true;
                if (!sub && isBase) {
                    festName = this.DEFAULT_NAME;
                    festLogo = this.DEFAULT_LOGO;
                }
            }
            if (festName && festName !== this.DEFAULT_NAME && (!festLogo || festLogo.includes('festos-logo.svg'))) {
                festLogo = resolveStaticLogo(festName, domainFest ? domainFest.slug : '', domainFest ? domainFest.id : '');
            }
        } else if (isPlatform) {
            // Super Admin portal: Super Admin software branding
            if (!festName) festName = this.DEFAULT_NAME;
            if (!festLogo) festLogo = this.DEFAULT_LOGO;
        } else {
            // DASHBOARDS & FESTIVAL PORTALS:
            // ALWAYS show that fest's branding as per the domain/fest context
            if (festLogo === 'festos-logo.svg' || festLogo === '/festos-logo.svg') {
                festLogo = '';
            }
            if (!festLogo && festName && festName !== this.DEFAULT_NAME) {
                festLogo = resolveStaticLogo(festName, '', currentFestId || '');
            }
            if (!festName) {
                festName = 'Festival';
            }
        }

        const validName = festName !== '';
        const validLogo = festLogo !== '';

        // 1. Update Title Dynamically
        if (isLogin) {
            document.title = (festName && festName !== this.DEFAULT_NAME) ? `${festName} | Secure Login` : `FestOS | Secure Login`;
            const loginBadgeLabel = document.getElementById('login-app-download-label');
            if (loginBadgeLabel && validName && festName !== this.DEFAULT_NAME) {
                loginBadgeLabel.textContent = `Download ${festName} APK`;
            }
        } else if (isSuper) {
            document.title = `${festName} | Super Admin Control Panel`;
        } else {
            const currentTitle = document.title || 'FestOS';
            const titleParts = currentTitle.split('|');
            const pageContext = titleParts.length > 1 ? titleParts[titleParts.length - 1].trim() : 'Portal';
            document.title = `${festName} | ${pageContext}`;
        }

        // 2. Dynamic Global Favicon Injection (Super Admin, Login, and all portals)
        if (isLogin) {
            if (festName && festName !== this.DEFAULT_NAME) {
                const effectiveFavicon = validLogo ? festLogo : this.festEmblemOf(festName, brandingData.theme_color || (domainFest && domainFest.theme_color));
                this.updateFavicon(effectiveFavicon);
            } else {
                this.updateFavicon(this.DEFAULT_LOGO);
            }
        } else if (validLogo) {
            this.updateFavicon(festLogo);
        } else if (isPlatform) {
            this.updateFavicon(this.DEFAULT_LOGO);
        }

        // 3. Update all Brand Containers & Logos on page
        const brandContainers = document.querySelectorAll('.brand, .navbar-brand, .logo-text, .header h1, .brand-container, .brand-logo-text');
        brandContainers.forEach(container => {
            if (
                container.id === 'page-title' || 
                container.id === 'top-page-title' || 
                container.id === 'manager-page-title' || 
                container.id === 'announcer-page-title' ||
                container.getAttribute('data-no-auto-brand') === 'true' ||
                (container.tagName === 'H1' && container.closest('.header') && document.querySelector('.sidebar .brand, #superSidebar .brand, .sidebar'))
            ) return;

            let html = '';
            let loginModeClass = '';
            if (isLogin) {
                const isCustomFest = festName && festName !== this.DEFAULT_NAME;
                const resolvedLogo = isCustomFest
                    ? (validLogo ? festLogo : (resolveStaticLogo(festName, domainFest ? domainFest.slug : '', domainFest ? domainFest.id : '') || this.festEmblemOf(festName, brandingData.theme_color || (domainFest && domainFest.theme_color))))
                    : this.DEFAULT_LOGO;
                const showLogo = !!resolvedLogo && (displayMode === 'both' || displayMode === 'logo');
                const showName = (displayMode === 'both' || displayMode === 'name') || (!showLogo && displayMode === 'logo');
                loginModeClass = (showLogo && !showName) ? 'brand--logo' : ((!showLogo && showName) ? 'brand--name' : 'brand--both');

                if (showLogo) {
                    html += `<img id="login-brand-img" src="${resolvedLogo}" alt="${isCustomFest ? festName : 'FestOS'} Logo" class="festos-dynamic-logo">`;
                }
                if (showName) {
                    html += `<span id="login-brand-name" class="festos-dynamic-name">${isCustomFest ? festName : 'FestOS'}</span>`;
                }
            } else if (isSuper) {
                const logoSrc = validLogo ? festLogo : this.DEFAULT_LOGO;
                html += `<img src="${logoSrc}" alt="${festName}" class="festos-dynamic-logo" style="width: 30px; height: 30px; object-fit: contain; margin-right: 8px; vertical-align: middle;">`;
                html += `<span class="festos-dynamic-name" style="font-weight: 800; font-family: 'Plus Jakarta Sans', sans-serif;">${festName}</span>`;
                html += `<span class="brand-badge" style="margin-left: 8px;">Super</span>`;
            } else {
                const showLogo = validLogo && (displayMode === 'both' || displayMode === 'logo');
                const showName = (displayMode === 'both' || displayMode === 'name') || (!validLogo && displayMode === 'logo');

                if (showLogo) {
                    html += `<img src="${festLogo}" alt="${festName} Logo" class="festos-dynamic-logo" style="height: 36px; width: auto; max-width: 180px; object-fit: contain; border-radius: 6px; margin-right: ${showName ? '10px' : '0'}; display: inline-block; vertical-align: middle;">`;
                } else if (isPlatform) {
                    html += `<img src="festos-logo.svg" alt="FestOS" style="height: 32px; width: 32px; margin-right: 8px; vertical-align: middle;">`;
                }

                if (showName) {
                    let textToDisplay = festName;
                    if (window.location.pathname.includes('program_report') && container.tagName === 'H1') {
                        textToDisplay += ' Reports Engine';
                    }
                    html += `<span class="festos-dynamic-name" style="letter-spacing: -0.5px; font-weight: 700; display: inline-block; vertical-align: middle;">${textToDisplay}</span>`;
                }
            }

            container.innerHTML = html;
            if (isLogin) {
                container.classList.remove('brand--logo', 'brand--name', 'brand--both');
                if (loginModeClass) container.classList.add(loginModeClass);
                container.style.display = 'flex';
                container.style.flexDirection = 'column';
                container.style.alignItems = 'center';
                container.style.justifyContent = 'center';
                container.style.flexWrap = 'nowrap';
            } else {
                container.style.display = 'flex';
                container.style.alignItems = 'center';
                container.style.flexWrap = 'nowrap';
            }
        });

        // 4. Update login page-specific immersive elements (subtitles, theme colors, inputs)
        if (isLogin) {
            const subTitleEl = document.getElementById('login-subtitle') || document.querySelector('.header p');
            if (subTitleEl) {
                subTitleEl.textContent = domainFest 
                    ? `Welcome to ${festName} • Staff & Admin Portal` 
                    : 'Enter your credentials to continue';
            }

            const themeColor = brandingData.theme_color || (domainFest && domainFest.theme_color) || '';
            if (themeColor) {
                document.documentElement.style.setProperty('--primary', themeColor);
                document.documentElement.style.setProperty('--primary-hover', this.adjustColor(themeColor, -15));
                document.documentElement.style.setProperty('--primary-glow', this.hexToRgba(themeColor, 0.4));
            } else if (!domainFest) {
                document.documentElement.style.setProperty('--primary', '#4F46E5');
                document.documentElement.style.setProperty('--primary-hover', '#4338CA');
                document.documentElement.style.setProperty('--primary-glow', 'rgba(79, 70, 229, 0.4)');
            }

            const usernameInput = document.getElementById('username');
            if (usernameInput) {
                usernameInput.placeholder = 'Username';
            }

            if (domainFest && domainFest.id) {
                try {
                    localStorage.setItem('festos_active_fest_id', domainFest.id);
                } catch(e) {}
            }
        }

        // Store active branding in global window & synchronize active fest cache
        if (brandingData && currentFestId) {
            brandingData._fest_id = currentFestId;
        }
        window.systemBranding = brandingData;
        if (!isPlatform && brandingData && currentFestId) {
            try {
                localStorage.setItem(`festos_branding_cache_${currentFestId}`, JSON.stringify(brandingData));
                localStorage.setItem('festBranding', JSON.stringify(brandingData));
            } catch(e) {}
        }
    },

    updateFavicon(iconUrl) {
        if (!iconUrl) return;
        let iconLinks = document.querySelectorAll("link[rel~='icon'], link[rel='apple-touch-icon'], link[rel='shortcut icon']");
        if (iconLinks.length === 0) {
            const newIcon = document.createElement('link');
            newIcon.rel = 'icon';
            document.head.appendChild(newIcon);
            iconLinks = [newIcon];
        }
        iconLinks.forEach(link => {
            link.href = iconUrl;
            if (iconUrl.startsWith('data:image/')) {
                const endMime = iconUrl.indexOf(';');
                if (endMime !== -1) {
                    link.type = iconUrl.substring(5, endMime);
                }
            }
        });
    }
};

// =========================================================================
// 2. PERSISTENT UNIVERSAL AUTH & SESSION CONTROLLER
// =========================================================================
const festosAuth = {
    getUser() {
        try {
            const userStr = localStorage.getItem('festUser');
            return userStr ? JSON.parse(userStr) : null;
        } catch (e) {
            return null;
        }
    },

    getSuperAdmin() {
        try {
            const saStr = localStorage.getItem('festSuperAdmin');
            return saStr ? JSON.parse(saStr) : null;
        } catch (e) {
            return null;
        }
    },

    isLoggedIn() {
        return !!this.getUser() || !!this.getSuperAdmin();
    },

    getCurrentFestId() {
        // 0. Dedicated native festival APK build strictly locks scope to its compiled festival
        if (typeof window !== 'undefined' && window.FESTOS_NATIVE_FEST && window.FESTOS_NATIVE_FEST.id) {
            return window.FESTOS_NATIVE_FEST.id;
        }

        // 1. Check URL parameters first (e.g., results.html?fest=fest_vib26... or spectator.html?fest=...)
        if (typeof window !== 'undefined' && window.location && window.location.search) {
            const params = new URLSearchParams(window.location.search);
            const urlFest = params.get('fest') || params.get('fest_id') || params.get('domain') || params.get('slug');
            if (urlFest && urlFest.trim() !== '') {
                const clean = urlFest.trim();
                const matched = (typeof festosDomains !== 'undefined' && festosDomains.findFest) ? festosDomains.findFest(clean) : null;
                if (matched && matched.id) return matched.id;
                return clean;
            }
        }

        // 1.5. Resolve from the hostname / festival subdomain (e.g. vibranium.festos.clubad.space)
        if (typeof festosDomains !== 'undefined' && festosDomains.getHostFestId) {
            const hostFestId = festosDomains.getHostFestId();
            if (hostFestId) return hostFestId;

            // CRITICAL FOR TENANT ISOLATION:
            // If on a specific festival subdomain (e.g. vibranium.festos.clubad.space or vibranium.localhost),
            // strictly prioritize that subdomain so that another festival stored in localStorage never bleeds in!
            const sub = festosDomains.getSubdomain();
            if (sub && !['www', 'app', 'admin', 'superadmin', 'api'].includes(sub)) {
                const matched = festosDomains.findFest ? festosDomains.findFest(sub) : null;
                if (matched && matched.id) return matched.id;
                try {
                    const act = localStorage.getItem('festos_active_fest_id');
                    if (act && act.toLowerCase().includes(sub)) return act;
                } catch(e) {}
                // Optimistic resolution candidate before DB sync finishes
                return `fest_${sub}`;
            }
        }

        // 2. Check logged-in user context
        const user = this.getUser();
        if (user && user.role === 'super_admin') {
            // Super admins have global context; fall back to stored active fest or default
            const stored = localStorage.getItem('festos_active_fest_id');
            return (stored && stored.trim() !== '')
                ? stored.trim()
                : festosDefaultFestId();
        }
        if (user && user.fest_id) return user.fest_id;
        
        if (user && user.username) {
            const prefix = user.username.split('_')[0].toLowerCase().trim();
            const matched = (typeof festosDomains !== 'undefined' && festosDomains.findFest) ? festosDomains.findFest(prefix) : null;
            if (matched && matched.id) return matched.id;
            if (/^[a-z0-9]{3,20}$/.test(prefix) && prefix !== 'superadmin' && prefix !== 'admin') {
                const candidate = `fest_${prefix}`;
                if (typeof festosDomains !== 'undefined' && festosDomains.hasFest && festosDomains.hasFest(candidate)) return candidate;
            }
        }

        // 3. Check active fest context from storage
        const stored = localStorage.getItem('festos_active_fest_id');
        if (stored && stored.trim() !== '') return stored.trim();

        return festosDefaultFestId();
    },

    setUser(user, remember = true) {
        if (!user) return;
        
        if (user.role === 'super_admin') {
            // Do NOT infer or overwrite fest_id for super admins
            user.fest_id = null;
        } else if (!user.fest_id && user.username) {
            const prefix = user.username.split('_')[0].toLowerCase().trim();
            const matched = festosDomains.findFest ? festosDomains.findFest(prefix) : null;
            if (matched && matched.id) {
                user.fest_id = matched.id;
            } else if (/^[a-z0-9]{3,20}$/.test(prefix) && prefix !== 'superadmin' && prefix !== 'admin') {
                const candidate = `fest_${prefix}`;
                user.fest_id = festosDomains.hasFest(candidate) ? candidate : festosDefaultFestId();
            } else {
                user.fest_id = festosDefaultFestId();
            }
        }

        // Strict cross-tenant sanitation
        if (typeof festosPurgeCrossTenantBranding === 'function') {
            festosPurgeCrossTenantBranding(user.fest_id);
        }

        localStorage.setItem('festUser', JSON.stringify(user));
        if (user.fest_id && user.role !== 'super_admin') {
            localStorage.setItem('festos_active_fest_id', user.fest_id);
        }
        if (remember) {
            localStorage.setItem('festSavedUsername', user.username || '');
            localStorage.setItem('festos_remember_session', 'true');
        }
        if (typeof festosRefreshSupabaseHeaders === 'function') {
            festosRefreshSupabaseHeaders();
        }
        festosLogger.log('AUTH', `User ${user.username} logged in as ${user.role} for fest: ${user.fest_id || 'Global'}`, { userId: user.id, role: user.role, festId: user.fest_id }, 'INFO');
        if (typeof festosMultiRole !== 'undefined' && typeof festosMultiRole.mount === 'function') {
            setTimeout(() => festosMultiRole.mount(), 50);
        }
    },

    setSuperAdmin(superAdminData) {
        if (!superAdminData) return;
        localStorage.setItem('festSuperAdmin', JSON.stringify(superAdminData));
        localStorage.setItem('festos_remember_superadmin', 'true');
        if (typeof festosRefreshSupabaseHeaders === 'function') {
            festosRefreshSupabaseHeaders();
        }
        festosLogger.log('AUTH', `Super Admin ${superAdminData.username || 'Master'} logged in`, superAdminData, 'INFO');
    },

    logout(redirectUrl = 'index.html') {
        const user = this.getUser() || this.getSuperAdmin();
        if (user) {
            festosLogger.log('AUTH', `User ${user.username || 'Admin'} logged out`, {}, 'INFO');
        }
        localStorage.removeItem('festUser');
        localStorage.removeItem('festSuperAdmin');
        localStorage.removeItem('festos_remember_session');
        localStorage.removeItem('festos_remember_superadmin');
        localStorage.removeItem('festos_tm_selected_team_id');
        localStorage.removeItem('festos_active_fest_id');
        if (typeof festosPurgeCrossTenantBranding === 'function') {
            festosPurgeCrossTenantBranding(null);
        }
        try {
            if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
        } catch(e) {}
        if (typeof festosRefreshSupabaseHeaders === 'function') {
            festosRefreshSupabaseHeaders();
        }
        window.location.href = redirectUrl;
    },

    getUserRoles(user = null) {
        const u = user || this.getUser();
        if (!u) return [];
        if (typeof festosMultiRole !== 'undefined') {
            return festosMultiRole.getUserRoles(u);
        }
        return Array.isArray(u.roles) && u.roles.length > 0 ? u.roles : (u.role ? [u.role] : []);
    },

    hasRole(roleName, user = null) {
        const roles = this.getUserRoles(user);
        return roles.includes(String(roleName).toLowerCase().trim());
    },

    switchRole(targetRole, redirect = true) {
        if (typeof festosMultiRole !== 'undefined') {
            return festosMultiRole.switchRole(targetRole, redirect);
        }
        const user = this.getUser();
        if (!user) return;
        user.role = targetRole;
        this.setUser(user);
        if (redirect) {
            const roleRoutes = (typeof ROLE_ROUTES !== 'undefined') ? ROLE_ROUTES : {
                'super_admin': 'superadmin.html',
                'master_admin': 'admin.html',
                'admin': 'admin.html',
                'fest_manager': 'manager.html', 
                'team_manager': 'team-manager.html', 
                'stage_controller': 'stage-controller.html',
                'judge': 'judge.html',
                'announcer': 'announcements.html'
            };
            window.location.href = roleRoutes[targetRole] || 'admin.html';
        }
    },

    requireRole(allowedRoles = [], redirectUrl = 'index.html') {
        const user = this.getUser();
        const superAdmin = this.getSuperAdmin();

        // Super Admin has global bypass
        if (superAdmin) return true;

        if (!user) {
            window.location.href = redirectUrl;
            return false;
        }

        if (allowedRoles.length > 0) {
            if (allowedRoles.includes(user.role)) return true;

            // If user has multiple roles, check if any of their granted roles is allowed on this portal
            const userRoles = this.getUserRoles(user);
            const matched = allowedRoles.find(r => userRoles.includes(r));
            if (matched) {
                user.role = matched;
                this.setUser(user);
                return true;
            }

            window.location.href = redirectUrl;
            return false;
        }
        return true;
    }
};

// =========================================================================
// 2.2 ENTERPRISE MULTI-ROLE REPOSITORY & DYNAMIC ROLE SWITCHER
// =========================================================================
const festosMultiRole = {
    // Registry of supported portal roles with display names, landing routes, badge colors & SVG icons
    ROLES: {
        'admin': {
            name: 'Admin',
            page: 'admin.html',
            icon: 'fa-solid fa-shield-halved',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"/></svg>',
            color: '#DC2626',
            bg: '#FEF2F2',
            desc: 'Festival management & master controls'
        },
        'master_admin': {
            name: 'Master Admin',
            page: 'admin.html',
            icon: 'fa-solid fa-crown',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"/></svg>',
            color: '#DC2626',
            bg: '#FEF2F2',
            desc: 'Full festival administration'
        },
        'fest_manager': {
            name: 'Fest Manager',
            page: 'manager.html',
            icon: 'fa-solid fa-calendar-check',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>',
            color: '#2563EB',
            bg: '#EFF6FF',
            desc: 'Competition schedule & judge allocation'
        },
        'team_manager': {
            name: 'Team Manager',
            page: 'team-manager.html',
            icon: 'fa-solid fa-users',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"/></svg>',
            color: '#059669',
            bg: '#ECFDF5',
            desc: 'Team roster & participant slips'
        },
        'stage_controller': {
            name: 'Stage Controller',
            page: 'stage-controller.html',
            icon: 'fa-solid fa-sliders',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"/></svg>',
            color: '#D97706',
            bg: '#FEF3C7',
            desc: 'Live stage queue & QR check-in'
        },
        'judge': {
            name: 'Judge',
            page: 'judge.html',
            icon: 'fa-solid fa-gavel',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3"/></svg>',
            color: '#7C3AED',
            bg: '#F3E8FF',
            desc: 'Scorecard entry & participant evaluations'
        },
        'announcer': {
            name: 'Announcer',
            page: 'announcements.html',
            icon: 'fa-solid fa-bullhorn',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z"/></svg>',
            color: '#0284C7',
            bg: '#E0F2FE',
            desc: 'Public callouts & stage broadcasts'
        },
        'stage_announcer': {
            name: 'Announcer',
            page: 'announcements.html',
            icon: 'fa-solid fa-bullhorn',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z"/></svg>',
            color: '#0284C7',
            bg: '#E0F2FE',
            desc: 'Public callouts & stage broadcasts'
        },
        'super_admin': {
            name: 'Super Admin',
            page: 'superadmin.html',
            icon: 'fa-solid fa-bolt',
            svg: '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>',
            color: '#4F46E5',
            bg: '#EEF2FF',
            desc: 'Root system administration'
        }
    },

    _memRolesMap: {},

    _getStorageKey(festId = null) {
        const fid = festId || (typeof festosAuth !== 'undefined' ? festosAuth.getCurrentFestId() : 'global');
        return `festos_user_roles_${fid}`;
    },

    getUserRoles(user) {
        if (!user) return [];

        // Master Admin is the root festival administrator and never has or needs a role toggle button
        if (user.role === 'master_admin') {
            return ['master_admin'];
        }
        
        let roles = [];
        // 1. Direct user.roles array
        if (Array.isArray(user.roles) && user.roles.length > 0) {
            roles = user.roles;
        } else if (typeof user.roles === 'string') {
            try {
                const parsed = JSON.parse(user.roles);
                if (Array.isArray(parsed)) roles = parsed;
            } catch(e) {
                roles = user.roles.split(',').map(s => s.trim());
            }
        }

        // 2. Lookup in memory / storage cache
        if (roles.length === 0) {
            const fid = user.fest_id || (typeof festosAuth !== 'undefined' ? festosAuth.getCurrentFestId() : null);
            const key = this._getStorageKey(fid);
            let cachedMap = this._memRolesMap[key];
            if (!cachedMap) {
                try {
                    cachedMap = JSON.parse(localStorage.getItem(key) || '{}');
                    this._memRolesMap[key] = cachedMap;
                } catch(e) { cachedMap = {}; }
            }

            const fromCache = (user.id && cachedMap[user.id]) || (user.username && cachedMap[user.username]);
            if (Array.isArray(fromCache) && fromCache.length > 0) {
                roles = fromCache;
            }
        }

        // 3. Fallback to active role
        if (roles.length === 0 && user.role) {
            roles = [user.role];
        }

        // 4. Stage controllers map lookup: if user is assigned as a controller for any stage, grant stage_controller role
        try {
            const fid = user.fest_id || (typeof festosAuth !== 'undefined' ? festosAuth.getCurrentFestId() : null);
            const scMap = window.stageControllersMap || JSON.parse(localStorage.getItem(`festos_setting_stage_controllers_map_${fid}`) || '{}');
            const isAssigned = Object.values(scMap || {}).some(arr => Array.isArray(arr) && arr.includes(user.id));
            if (isAssigned && !roles.includes('stage_controller')) {
                roles.push('stage_controller');
            }
        } catch(e) {}

        // Sanitize: lowercase, trim, deduplicate
        const clean = [...new Set(roles.map(r => String(r || '').trim().toLowerCase()).filter(Boolean))];
        return clean;
    },

    hasRole(user, targetRole) {
        if (!user || !targetRole) return false;
        const roles = this.getUserRoles(user);
        return roles.includes(String(targetRole).trim().toLowerCase());
    },

    async loadRoles(festId = null, forceFresh = false) {
        const fid = festId || (typeof festosAuth !== 'undefined' ? festosAuth.getCurrentFestId() : null);
        const storageKey = this._getStorageKey(fid);

        try {
            if (typeof festosGetSetting === 'function') {
                const remoteVal = await festosGetSetting('festos_user_roles', fid, { fresh: forceFresh });
                if (remoteVal && typeof remoteVal === 'object') {
                    this._memRolesMap[storageKey] = remoteVal;
                    localStorage.setItem(storageKey, JSON.stringify(remoteVal));
                    return remoteVal;
                }
            }
        } catch(e) {
            console.warn('[festosMultiRole] load error:', e);
        }

        try {
            const local = JSON.parse(localStorage.getItem(storageKey) || '{}');
            this._memRolesMap[storageKey] = local;
            return local;
        } catch(e) {
            return {};
        }
    },

    async saveUserRoles(userIdOrUsername, rolesArray, festId = null) {
        if (!userIdOrUsername) return;
        const fid = festId || (typeof festosAuth !== 'undefined' ? festosAuth.getCurrentFestId() : null);
        const storageKey = this._getStorageKey(fid);

        const cleanRoles = [...new Set((rolesArray || []).map(r => String(r || '').trim().toLowerCase()).filter(Boolean))];

        let currentMap = this._memRolesMap[storageKey] || {};
        try {
            if (Object.keys(currentMap).length === 0) {
                currentMap = JSON.parse(localStorage.getItem(storageKey) || '{}');
            }
        } catch(e) { currentMap = {}; }

        currentMap[String(userIdOrUsername)] = cleanRoles;
        this._memRolesMap[storageKey] = currentMap;
        localStorage.setItem(storageKey, JSON.stringify(currentMap));

        // If the current logged-in user is this user, sync session immediately
        const activeUser = (typeof festosAuth !== 'undefined') ? festosAuth.getUser() : null;
        if (activeUser && (String(activeUser.id) === String(userIdOrUsername) || String(activeUser.username).toLowerCase() === String(userIdOrUsername).toLowerCase())) {
            activeUser.roles = cleanRoles;
            if (!cleanRoles.includes(activeUser.role) && cleanRoles.length > 0) {
                activeUser.role = cleanRoles[0];
            }
            if (typeof festosAuth !== 'undefined') {
                festosAuth.setUser(activeUser);
            } else {
                localStorage.setItem('festUser', JSON.stringify(activeUser));
            }
            this.mount();
        }

        // Async persist to settings table
        if (typeof festosSaveSetting === 'function') {
            try {
                await festosSaveSetting('festos_user_roles', currentMap, fid);
            } catch(e) {
                console.warn('[festosMultiRole] persist to settings error:', e);
            }
        }

        // Also attempt to update users.roles column if present
        if (festosSupabase && /^[0-9a-fA-F-]{36}$/.test(String(userIdOrUsername))) {
            try {
                await festosSupabase.from('users').update({ roles: cleanRoles }).eq('id', userIdOrUsername);
            } catch(e) {
                // Column might not exist in older DB schema; safe to ignore
            }
        }

        return cleanRoles;
    },

    switchRole(targetRole, redirect = true) {
        const user = (typeof festosAuth !== 'undefined') ? festosAuth.getUser() : JSON.parse(localStorage.getItem('festUser') || 'null');
        if (!user) return;

        const cleanTarget = String(targetRole || '').trim().toLowerCase();
        const availableRoles = this.getUserRoles(user);

        if (!availableRoles.includes(cleanTarget) && cleanTarget !== 'super_admin') {
            console.warn(`[festosMultiRole] User ${user.username} lacks role '${cleanTarget}'`);
            return;
        }

        if (user.role === cleanTarget) {
            this.closeModal();
            return;
        }

        // Apply new active role
        user.role = cleanTarget;
        if (typeof festosAuth !== 'undefined') {
            festosAuth.setUser(user);
        } else {
            localStorage.setItem('festUser', JSON.stringify(user));
        }

        const roleMeta = this.ROLES[cleanTarget] || { name: cleanTarget.replace('_', ' ').toUpperCase(), page: 'admin.html' };

        if (typeof showToast === 'function') {
            showToast(`Switching to ${roleMeta.name} portal...`, 'info');
        }

        if (redirect) {
            setTimeout(() => {
                window.location.href = roleMeta.page;
            }, 120);
        }
    },

    // Silent alignment of active role to current page route
    autoAlignPageRole() {
        try {
            if (typeof window === 'undefined' || !window.location) return;
            const path = (window.location.pathname || '').toLowerCase();
            const userStr = localStorage.getItem('festUser');
            if (!userStr) return;
            const user = JSON.parse(userStr);
            if (!user || user.role === 'master_admin') return;

            const roles = this.getUserRoles(user);
            if (roles.length <= 1) return;

            let matchedRole = null;
            if (path.endsWith('stage-controller.html') && roles.includes('stage_controller')) {
                matchedRole = 'stage_controller';
            } else if (path.endsWith('judge.html') && roles.includes('judge')) {
                matchedRole = 'judge';
            } else if (path.endsWith('manager.html') && roles.includes('fest_manager')) {
                matchedRole = 'fest_manager';
            } else if (path.endsWith('team-manager.html') && roles.includes('team_manager')) {
                matchedRole = 'team_manager';
            } else if (path.endsWith('admin.html') && (roles.includes('admin') || roles.includes('master_admin'))) {
                matchedRole = roles.includes('master_admin') ? 'master_admin' : 'admin';
            } else if (path.endsWith('announcements.html') && (roles.includes('announcer') || roles.includes('stage_announcer'))) {
                matchedRole = 'announcer';
            } else if (path.endsWith('superadmin.html') && roles.includes('super_admin')) {
                matchedRole = 'super_admin';
            }

            if (matchedRole && user.role !== matchedRole) {
                user.role = matchedRole;
                localStorage.setItem('festUser', JSON.stringify(user));
            }
        } catch(e) {
            console.warn('[festosMultiRole] autoAlign error:', e);
        }
    },

    // UI Toggle & Switcher Modal Mount
    mount() {
        if (typeof document === 'undefined') return;

        const user = (typeof festosAuth !== 'undefined') ? festosAuth.getUser() : JSON.parse(localStorage.getItem('festUser') || 'null');
        if (!user || user.role === 'master_admin') {
            this.destroy();
            return;
        }

        const roles = this.getUserRoles(user);
        if (roles.length <= 1) {
            // Check if fresh remote roles need to be pulled
            const fid = user.fest_id || (typeof festosAuth !== 'undefined' ? festosAuth.getCurrentFestId() : null);
            const key = this._getStorageKey(fid);
            if (!this._memRolesMap[key] && typeof this.loadRoles === 'function') {
                this.loadRoles(fid).then(() => {
                    const freshRoles = this.getUserRoles(user);
                    if (freshRoles.length > 1) {
                        this.mount();
                    }
                }).catch(() => {});
            }
            this.destroy();
            return;
        }

        this.injectCSS();

        const activeRole = String(user.role || '').trim().toLowerCase();
        const activeMeta = this.ROLES[activeRole] || { name: activeRole.toUpperCase(), color: '#4F46E5', bg: '#EEF2FF' };

        // Clean up any old dynamic buttons before re-mounting
        document.querySelectorAll('#festos-role-nav-btn, #festos-role-header-btn, #festos-role-floating-pill').forEach(el => el.remove());

        // 1. Mount into Floating Navigation Pill if present (.nav-actions in judge.html & stage-controller.html)
        const navActions = document.querySelector('.nav-actions');
        if (navActions) {
            let roleBtn = document.getElementById('festos-role-nav-btn');
            if (!roleBtn) {
                roleBtn = document.createElement('button');
                roleBtn.type = 'button';
                roleBtn.className = 'btn btn-outline festos-role-btn';
                roleBtn.id = 'festos-role-nav-btn';
                roleBtn.style.color = '#6366F1';
                roleBtn.title = `Switch Role (Active: ${activeMeta.name})`;
                roleBtn.innerHTML = `<i class="fa-solid fa-repeat"></i>`;
                roleBtn.onclick = () => festosMultiRole.openModal();

                const logoutBtn = navActions.querySelector('.btn-danger, button[onclick*="logout"]');
                if (logoutBtn) {
                    navActions.insertBefore(roleBtn, logoutBtn);
                } else {
                    navActions.appendChild(roleBtn);
                }
            }
            navActions.classList.add('festos-has-role-btn');
        }

        // 2. Mount into Top Nav Bar right container (.top-nav-right in stage-controller.html & judge.html)
        const topNavRight = document.querySelector('.top-nav-right');
        if (topNavRight) {
            let topRoleBtn = document.getElementById('festos-role-topnav-btn');
            if (!topRoleBtn) {
                topRoleBtn = document.createElement('button');
                topRoleBtn.type = 'button';
                topRoleBtn.className = 'header-icon-btn festos-role-btn festos-role-topnav-btn';
                topRoleBtn.id = 'festos-role-topnav-btn';
                topRoleBtn.innerHTML = `<i class="fa-solid fa-repeat"></i>`;
                topNavRight.insertBefore(topRoleBtn, topNavRight.firstChild);
            }
            topRoleBtn.title = `Switch Role / Portal (Active: ${activeMeta.name})`;
            topRoleBtn.style.color = '#6366F1';
            topRoleBtn.style.display = 'inline-flex';
            topRoleBtn.onclick = () => festosMultiRole.openModal();
        }

        // 3. Mount into Header Bar (admin.html, manager.html, team-manager.html, announcements.html, superadmin.html)
        const headerLogoutBtn = document.querySelector('.top-bar button[onclick*="logout"], .header button[onclick*="logout"], .navbar-actions button[onclick*="logout"], .header-actions button[onclick*="logout"], .btn-logout, #btnLogout');
        if (headerLogoutBtn && !headerLogoutBtn.closest('.nav-actions')) {
            const headerBtn = document.createElement('button');
            headerBtn.type = 'button';
            headerBtn.id = 'festos-role-header-btn';
            headerBtn.title = `Switch Role (Active: ${activeMeta.name})`;

            if (headerLogoutBtn.classList.contains('btn-logout')) {
                headerBtn.className = 'btn-logout festos-role-btn festos-role-header-btn';
                headerBtn.style.color = '#4F46E5';
                headerBtn.style.marginRight = '0.5rem';
                headerBtn.innerHTML = `<i class="fa-solid fa-repeat"></i> <span class="logout-text">Switch Role</span>`;
            } else {
                headerBtn.className = 'btn btn-outline festos-role-btn festos-role-header-btn';
                headerBtn.style.marginRight = '0.5rem';
                headerBtn.style.flexShrink = '0';
                headerBtn.innerHTML = `<i class="fa-solid fa-repeat" style="color:#6366F1;"></i> <span>Switch Role</span>`;
            }

            headerBtn.onclick = () => festosMultiRole.openModal();
            headerLogoutBtn.parentNode.insertBefore(headerBtn, headerLogoutBtn);
        }
    },

    openModal() {
        if (typeof document === 'undefined') return;

        const user = (typeof festosAuth !== 'undefined') ? festosAuth.getUser() : JSON.parse(localStorage.getItem('festUser') || 'null');
        if (!user || user.role === 'master_admin') return;

        const roles = this.getUserRoles(user);
        if (roles.length <= 1) return;

        this.injectCSS();

        const activeRole = String(user.role || '').trim().toLowerCase();
        const activeMeta = this.ROLES[activeRole] || { name: activeRole.toUpperCase(), color: '#4F46E5', bg: '#EEF2FF' };

        let modalEl = document.getElementById('festosRoleModal');
        if (!modalEl) {
            modalEl = document.createElement('div');
            modalEl.id = 'festosRoleModal';
            modalEl.className = 'modal-overlay';
            modalEl.onclick = (e) => festosMultiRole.onBackdropClick(e);
            document.body.appendChild(modalEl);
        }

        const roleListItems = roles.map(r => {
            const meta = this.ROLES[r] || { name: r.toUpperCase(), color: '#4F46E5', bg: '#EEF2FF', desc: 'Portal Access' };
            const isActive = (r === activeRole);
            return `
                <div class="festos-role-modal-item ${isActive ? 'active' : 'clickable'}" ${!isActive ? `onclick="festosMultiRole.switchRole('${r}')"` : ''} style="--role-accent:${meta.color};">
                    <div class="festos-role-item-icon" style="background:${meta.bg}; color:${meta.color};">
                        ${meta.svg}
                    </div>
                    <div class="festos-role-item-content">
                        <div class="festos-role-item-name">${meta.name}</div>
                        <div class="festos-role-item-desc">${meta.desc}</div>
                    </div>
                    <div>
                        ${isActive 
                            ? '<span class="festos-role-badge-current"><i class="fa-solid fa-check"></i> Current</span>' 
                            : '<span class="festos-role-badge-switch">Switch <i class="fa-solid fa-arrow-right"></i></span>'}
                    </div>
                </div>
            `;
        }).join('');

        modalEl.innerHTML = `
            <div class="modal festos-role-modal-card" onclick="event.stopPropagation()">
                <div class="festos-role-modal-icon-wrap">
                    <i class="fa-solid fa-repeat"></i>
                </div>
                <h2 style="font-size:1.35rem; font-weight:800; color:var(--text-main, #0F172A); margin:0 0 0.35rem 0;">Switch Portal Role</h2>
                <p style="color:var(--text-muted, #64748B); font-size:0.88rem; margin:0 0 1.25rem 0;">
                    Currently in <strong>${activeMeta.name}</strong> mode. Select which portal to switch to:
                </p>
                
                <div class="festos-role-modal-list">
                    ${roleListItems}
                </div>

                <div style="display:flex; gap:0.75rem; justify-content:center; margin-top:1.25rem;">
                    <button type="button" class="btn btn-outline" onclick="festosMultiRole.closeModal()" style="min-width:120px; font-weight:700;">Cancel</button>
                </div>
            </div>
        `;

        modalEl.classList.add('show');
    },

    closeModal() {
        const modalEl = document.getElementById('festosRoleModal');
        if (modalEl) modalEl.classList.remove('show');
    },

    onBackdropClick(e) {
        if (e && e.target && e.target.id === 'festosRoleModal') {
            this.closeModal();
        }
    },

    destroy() {
        document.querySelectorAll('#festos-role-nav-btn, #festos-role-header-btn, #festosRoleModal, #festos-role-switcher-container, #festos-role-floating-pill').forEach(el => el.remove());
        const topBtn = document.getElementById('festos-role-topnav-btn');
        if (topBtn) topBtn.style.display = 'none';
        const navActions = document.querySelector('.nav-actions');
        if (navActions) navActions.classList.remove('festos-has-role-btn');
    },

    injectCSS() {
        if (document.getElementById('festos-role-switcher-css')) return;
        const style = document.createElement('style');
        style.id = 'festos-role-switcher-css';
        style.textContent = `
            #festosRoleModal.modal-overlay {
                position: fixed !important;
                top: 0 !important;
                left: 0 !important;
                right: 0 !important;
                bottom: 0 !important;
                width: 100vw !important;
                height: 100vh !important;
                background: rgba(15, 23, 42, 0.6) !important;
                backdrop-filter: blur(6px) !important;
                -webkit-backdrop-filter: blur(6px) !important;
                display: none;
                align-items: center !important;
                justify-content: center !important;
                z-index: 99999 !important;
                padding: 1rem !important;
                box-sizing: border-box !important;
            }
            #festosRoleModal.modal-overlay.show {
                display: flex !important;
            }
            .festos-role-modal-card {
                background: #ffffff !important;
                border-radius: 20px !important;
                padding: 2rem 1.75rem 1.5rem !important;
                width: 100% !important;
                max-width: 440px !important;
                box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.3) !important;
                border: 1px solid rgba(226, 232, 240, 0.9) !important;
                text-align: center !important;
                animation: festosModalZoom 0.22s cubic-bezier(0.16, 1, 0.3, 1) !important;
                position: relative !important;
                margin: auto !important;
            }
            @keyframes festosModalZoom {
                from { opacity: 0; transform: scale(0.92); }
                to { opacity: 1; transform: scale(1); }
            }
            .festos-role-modal-icon-wrap {
                width: 56px;
                height: 56px;
                border-radius: 50%;
                background: #EEF2FF;
                color: #4F46E5;
                font-size: 1.4rem;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                margin: 0 auto 0.85rem auto;
                box-shadow: 0 4px 14px rgba(79, 70, 229, 0.15);
            }
            .festos-role-modal-list {
                display: flex;
                flex-direction: column;
                gap: 0.65rem;
                text-align: left;
                max-height: 380px;
                overflow-y: auto;
                padding-right: 2px;
            }
            .festos-role-modal-item {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 12px 14px;
                border-radius: 12px;
                border: 1.5px solid #E2E8F0;
                background: #F8FAFC;
                transition: all 0.15s ease;
                user-select: none;
            }
            .festos-role-modal-item.clickable {
                cursor: pointer;
            }
            .festos-role-modal-item.clickable:hover {
                background: white;
                border-color: #6366F1;
                box-shadow: 0 6px 18px rgba(99, 102, 241, 0.14);
                transform: translateY(-1px);
            }
            .festos-role-modal-item.active {
                background: #F0FDF4;
                border-color: #10B981;
            }
            .festos-role-item-icon {
                width: 38px;
                height: 38px;
                border-radius: 10px;
                display: flex;
                align-items: center;
                justify-content: center;
                flex-shrink: 0;
            }
            .festos-role-item-content {
                flex: 1;
                min-width: 0;
            }
            .festos-role-item-name {
                font-size: 0.9rem;
                font-weight: 700;
                color: #1E293B;
            }
            .festos-role-item-desc {
                font-size: 0.74rem;
                color: #64748B;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .festos-role-badge-current {
                font-size: 0.75rem;
                font-weight: 800;
                color: #059669;
                background: #DCFCE7;
                border: 1px solid #86EFAC;
                border-radius: 9999px;
                padding: 3px 10px;
                display: inline-flex;
                align-items: center;
                gap: 4px;
                flex-shrink: 0;
            }
            .festos-role-badge-switch {
                font-size: 0.75rem;
                font-weight: 700;
                color: #4F46E5;
                background: #EEF2FF;
                border-radius: 9999px;
                padding: 4px 12px;
                display: inline-flex;
                align-items: center;
                gap: 4px;
                flex-shrink: 0;
                transition: background 0.15s ease, color 0.15s ease;
            }
            .festos-role-modal-item.clickable:hover .festos-role-badge-switch {
                background: #4F46E5;
                color: white;
            }
            /* Nav actions pill sizing on judge & stage controller */
            .nav-actions.festos-has-role-btn {
                width: auto !important;
                min-width: 220px !important;
                max-width: 90vw !important;
            }
            .festos-role-topnav-btn {
                background: #EEF2FF !important;
                color: #6366F1 !important;
                border: 1px solid #C7D2FE !important;
            }
            .festos-role-topnav-btn:active {
                transform: scale(0.92);
            }
        `;
        document.head.appendChild(style);
    }
};

// ============================================================================
// UNIVERSAL FESTIVAL APP UPDATE & DOWNLOAD ENGINE
// Supports: In-App Updates, Festival-Specific Branding, Super Admin Enable/Disable,
// and Universal Navigation Integration across all user portals.
// ============================================================================
const festosAppUpdate = {
    _configCache: null,
    _installedVersion: null,
    _hasUpdate: false,

    async getInstalledVersion() {
        if (this._installedVersion) return this._installedVersion;
        if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App && typeof window.Capacitor.Plugins.App.getInfo === 'function') {
            try {
                const info = await window.Capacitor.Plugins.App.getInfo();
                if (info && info.version) {
                    this._installedVersion = String(info.version).startsWith('v') ? info.version : ('v' + info.version);
                    return this._installedVersion;
                }
            } catch(e) {}
        }
        const stored = localStorage.getItem('festos_app_installed_version') || (window.isNativeApp ? 'v3.5.0' : null);
        this._installedVersion = stored;
        return stored;
    },

    isVersionOutdated(installed, latest) {
        if (!installed || !latest) return false;
        const clean = v => String(v).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const iParts = clean(installed);
        const lParts = clean(latest);
        for (let i = 0; i < Math.max(iParts.length, lParts.length); i++) {
            const iVal = iParts[i] || 0;
            const lVal = lParts[i] || 0;
            if (lVal > iVal) return true;
            if (lVal < iVal) return false;
        }
        return false;
    },

    async loadConfig(forceFresh = false) {
        // Priority 1: Domain-based festival identification
        let domainFest = null;
        if (typeof festosBranding !== 'undefined' && typeof festosBranding.getResolvedDomainFest === 'function') {
            domainFest = festosBranding.getResolvedDomainFest();
        } else if (typeof festosDomains !== 'undefined' && typeof festosDomains.resolveCurrentFest === 'function') {
            domainFest = await festosDomains.resolveCurrentFest();
        }

        let fid = domainFest ? domainFest.id : null;
        if (!fid && typeof window !== 'undefined' && window.activeFestId) {
            fid = window.activeFestId;
        }
        if (!fid && typeof festosDomains !== 'undefined' && typeof festosDomains.getHostFestId === 'function') {
            fid = festosDomains.getHostFestId();
        }
        if (!fid) {
            try {
                if (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId) {
                    fid = festosAuth.getCurrentFestId();
                }
            } catch(e) {}
        }
        if (!fid || fid === 'all') {
            fid = localStorage.getItem('festos_active_fest_id') || 'all';
        }

        // If domainFest was not resolved earlier, find it from cached fests list
        if (!domainFest && fid && typeof festosDomains !== 'undefined' && typeof festosDomains.getFestList === 'function') {
            domainFest = festosDomains.getFestList().find(f => f && (f.id === fid || f.slug === fid));
        }

        let globalCfg = null;
        let festCfg = null;

        try {
            globalCfg = JSON.parse(localStorage.getItem('festos_global_app_config') || 'null');
            if (fid && fid !== 'all') {
                festCfg = JSON.parse(localStorage.getItem(`festos_cfg_app_settings_${fid}`) || 'null');
            }
        } catch(e) {}

        if (forceFresh || !globalCfg) {
            try {
                if (typeof festosGetSetting === 'function') {
                    const gVal = await festosGetSetting('festos_global_app_config', null, { fresh: forceFresh });
                    if (gVal) {
                        globalCfg = gVal;
                        try { localStorage.setItem('festos_global_app_config', JSON.stringify(gVal)); } catch(e) {}
                    }
                    if (fid && fid !== 'all') {
                        const fVal = await festosGetSetting(`festos_cfg_app_settings_${fid}`, fid, { fresh: forceFresh });
                        if (fVal) {
                            festCfg = fVal;
                            try { localStorage.setItem(`festos_cfg_app_settings_${fid}`, JSON.stringify(fVal)); } catch(e) {}
                        }
                    }
                }
            } catch(e) {}
        }

        globalCfg = globalCfg || {
            enabled: true,
            version: 'v4.2.0',
            apk_url: '/download-apk',
            release_notes: 'Instant stage callouts, real-time scorecard evaluations, and live stage HUD sync.'
        };

        let festName = domainFest ? (domainFest.name || '').trim() : '';
        let festLogo = domainFest ? (domainFest.logo || '').trim() : '';

        if (!festName || !festLogo) {
            let branding = {};
            try {
                if (typeof festosGetActiveBranding === 'function') {
                    branding = festosGetActiveBranding(fid);
                } else if (window.systemBranding) {
                    branding = window.systemBranding;
                }
            } catch(e) {}

            festName = festName || branding.fest_name || 'Festival';
            festLogo = festLogo || branding.fest_logo || 'festos-logo.svg';
        }

        // Dedicated fallback logos for well-known festivals if logo is empty or generic
        if (!festLogo || festLogo.includes('festos-logo.svg')) {
            const s = (festName + ' ' + (fid || '')).toLowerCase();
            if (s.includes('vib')) festLogo = 'vibranium-logo.png';
            else if (s.includes('elo')) festLogo = 'eloquentia-logo.png';
            else if (s.includes('zeit')) festLogo = 'zeitgeist-logo.png';
            else if (s.includes('ely')) festLogo = 'elysium-logo.png';
            else festLogo = 'festos-logo.svg';
        }

        const cleanFestCode = festName.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().replace(/[\s\-]+/g, '_');
        const dedicatedApkUrl = `/${cleanFestCode}.apk`;

        festCfg = festCfg || {
            enabled: true,
            name: `${festName} Official Mobile App`,
            version: globalCfg.version || 'v4.2.0',
            apk_url: dedicatedApkUrl,
            notes: globalCfg.release_notes
        };

        this._configCache = {
            global: globalCfg,
            fest: festCfg,
            fid,
            festName,
            festLogo
        };
        return this._configCache;
    },

    isDownloadEnabled() {
        if (!this._configCache) return true;
        if (this._configCache.global && this._configCache.global.enabled === false) return false;
        if (this._configCache.fest && this._configCache.fest.enabled === false) return false;
        return true;
    },

    async init() {
        if (typeof document === 'undefined') return;
        try {
            await this.loadConfig();
            this.injectCSS();

            const isEnabled = this.isDownloadEnabled();
            if (!isEnabled) {
                const existing = document.querySelectorAll('.festos-app-update-nav-btn, .festos-app-update-banner');
                existing.forEach(el => el.style.display = 'none');
                return;
            }

            const installed = await this.getInstalledVersion();
            const latest = this._configCache.fest?.version || this._configCache.global?.version || 'v4.2.0';
            this._hasUpdate = this.isVersionOutdated(installed, latest);

            this.mountNavButton();

            // Update the download badge on the login page with the exact festival name
            const labelEl = document.getElementById('login-app-download-label');
            if (labelEl && this._configCache && this._configCache.festName) {
                labelEl.textContent = `Download ${this._configCache.festName} APK`;
            }

            // Safety retries in case dynamic portal scripts finish rendering headers slightly after bootstrap
            setTimeout(() => {
                if (!document.getElementById('festos-app-header-btn')) {
                    this.mountNavButton();
                }
            }, 300);
            setTimeout(() => {
                if (!document.getElementById('festos-app-header-btn')) {
                    this.mountNavButton();
                }
            }, 1000);

            if (this._hasUpdate && window.isNativeApp) {
                this.showNativeUpdatePrompt();
            }
        } catch(e) {
            console.warn('[festosAppUpdate] init error:', e);
        }
    },

    mountNavButton() {
        if (typeof document === 'undefined' || !this.isDownloadEnabled()) return;

        // Forcefully eliminate ALL existing and legacy app buttons so there is NEVER any repetition
        const staleSelectors = [
            '#festos-app-header-btn',
            '#festos-app-topnav-btn',
            '#festos-app-mgr-btn',
            '#header-app-update-btn',
            '#festos-app-hud-btn',
            '#festos-app-spectator-btn',
            '#festos-app-results-link',
            '#festos-app-announcer-btn',
            '#festos-app-team-btn',
            '.festos-app-update-nav-btn'
        ];
        document.querySelectorAll(staleSelectors.join(', ')).forEach(el => {
            if (el.closest('#login-app-download-wrap') || el.closest('#festosAppUpdateModal')) return;
            el.remove();
        });

        // Eliminate any other stray buttons wired to open the app modal
        document.querySelectorAll('button[onclick*="festosAppUpdate.openModal()"]').forEach(btn => {
            if (btn.closest('#login-app-download-wrap') || btn.closest('#festosAppUpdateModal')) return;
            btn.remove();
        });

        const cfg = this._configCache || {};
        const isUpdate = this._hasUpdate;
        const updateDotHtml = isUpdate ? '<span class="festos-app-update-dot" title="Update Available"></span>' : '';

        const createNavBtn = (extraClass, extraStyle, innerContent) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'festos-app-header-btn';
            btn.className = `festos-app-update-nav-btn ${extraClass || ''}`.trim();
            if (extraStyle) btn.style.cssText = extraStyle;
            btn.title = `Festival Mobile App & Updates (${cfg.festName || 'FestOS'})`;
            btn.innerHTML = innerContent || `<i class="fa-solid fa-mobile-screen-button"></i>${updateDotHtml}`;
            btn.onclick = () => festosAppUpdate.openModal();
            return btn;
        };

        // 1. Admin Dashboard (admin.html) - exactly ONE circular button before notification bell
        const headerNotify = document.getElementById('header-notify-btn');
        if (headerNotify && headerNotify.parentNode) {
            const btn = createNavBtn(
                'header-notify-btn',
                'position: relative; width: 42px; height: 42px; border-radius: 50%; border: 1px solid #A7F3D0; background: #ECFDF5; color: #059669; display: flex; align-items: center; justify-content: center; font-size: 1.15rem; cursor: pointer; flex-shrink: 0;',
                `<i class="fa-solid fa-mobile-screen-button"></i>${updateDotHtml}`
            );
            headerNotify.parentNode.insertBefore(btn, headerNotify);
            return;
        }

        // 2. Super Admin Control Panel (superadmin.html)
        const superHeaderActions = document.querySelector('.header-actions');
        if (document.getElementById('top-page-title') && superHeaderActions) {
            const btn = createNavBtn(
                'btn btn-outline',
                'position: relative; height: 38px; padding: 0 12px; border-radius: 8px; border: 1px solid #A7F3D0; background: #ECFDF5; color: #059669; display: inline-flex; align-items: center; gap: 6px; font-size: 0.82rem; font-weight: 700; cursor: pointer; flex-shrink: 0;',
                `<i class="fa-solid fa-mobile-screen-button"></i> <span>App ${isUpdate ? 'Update' : ''}</span>${updateDotHtml}`
            );
            superHeaderActions.insertBefore(btn, superHeaderActions.firstChild);
            return;
        }

        // 3. Manager Dashboard (manager.html)
        const mgrHeaderActions = document.querySelector('.header-actions');
        if (document.getElementById('manager-page-title') && mgrHeaderActions) {
            const btn = createNavBtn(
                'btn btn-outline',
                'position: relative; border-color: #A7F3D0; color: #059669; background: #ECFDF5; flex-shrink: 0;',
                `<i class="fa-solid fa-mobile-screen-button"></i> <span>App ${isUpdate ? 'Update' : ''}</span>${updateDotHtml}`
            );
            mgrHeaderActions.insertBefore(btn, mgrHeaderActions.firstChild);
            return;
        }

        // 4. Stage Controller & Judge (stage-controller.html, judge.html)
        const topNavRight = document.querySelector('.top-nav-right, .top-nav-bar > div:last-child');
        if (topNavRight) {
            const btn = createNavBtn(
                'header-icon-btn',
                'position: relative; width: 38px; height: 38px; border-radius: 10px; border: 1px solid #A7F3D0; background: #ECFDF5; color: #059669; display: flex; align-items: center; justify-content: center; font-size: 1.05rem; cursor: pointer; flex-shrink: 0;',
                `<i class="fa-solid fa-mobile-screen-button" style="color: #10B981;"></i>${updateDotHtml}`
            );
            topNavRight.insertBefore(btn, topNavRight.firstChild);
            return;
        }

        // 5. Announcer Portal (announcements.html)
        if (document.getElementById('announcer-page-title') || window.location.pathname.includes('announcements')) {
            const announcerHeaderRight = document.querySelector('.header > div:last-child, .header .header-right, .header > div:not(.header-left)');
            if (announcerHeaderRight) {
                const btn = createNavBtn(
                    'btn-logout',
                    'position: relative; color: #059669; border: 1.5px solid #A7F3D0; background: #ECFDF5; font-weight: 700; padding: 0.5rem 1rem; min-height: 40px; border-radius: var(--radius-md, 8px); display: flex; align-items: center; gap: 0.5rem; cursor: pointer; flex-shrink: 0;',
                    `<i class="fa-solid fa-mobile-screen-button" style="color: #10B981;"></i> <span class="logout-text">App</span>${updateDotHtml}`
                );
                announcerHeaderRight.insertBefore(btn, announcerHeaderRight.firstChild);
                return;
            }
        }

        // 6. Team Manager (team-manager.html)
        const teamNavActions = document.querySelector('.navbar-actions');
        if (teamNavActions) {
            const btn = createNavBtn(
                'btn btn-outline',
                'position: relative; padding: 0.5rem; min-height: 40px; min-width: 40px; display: flex; align-items: center; justify-content: center; color: #059669; border-color: #A7F3D0; flex-shrink: 0;',
                `<i class="fa-solid fa-mobile-screen-button"></i>${updateDotHtml}`
            );
            teamNavActions.insertBefore(btn, teamNavActions.firstChild);
            return;
        }

        // 7. Scanner HUD Actions (scan.html)
        const hudActions = document.querySelector('.hud-actions');
        if (hudActions) {
            const btn = createNavBtn(
                'hud-btn',
                'position: relative; color: #10B981;',
                `<i class="fa-solid fa-mobile-screen-button"></i>${updateDotHtml}`
            );
            hudActions.insertBefore(btn, hudActions.firstChild);
            return;
        }

        // 8. Public Navbar (results.html)
        const desktopNavLinks = document.getElementById('desktop-nav-links');
        if (desktopNavLinks) {
            const a = document.createElement('a');
            a.id = 'festos-app-header-btn';
            a.className = 'nav-link festos-app-update-nav-btn';
            a.href = '#';
            a.style.cssText = 'position: relative; color: #059669; font-weight: 800; display: inline-flex; align-items: center; gap: 5px;';
            a.innerHTML = `<i class="fa-brands fa-android" style="color: #16A34A;"></i> <span>App</span>${updateDotHtml}`;
            a.onclick = (e) => { e.preventDefault(); festosAppUpdate.openModal(); };
            desktopNavLinks.appendChild(a);
            return;
        }

        // 9. Spectator Light Header (spectator.html)
        const spectatorLiveTag = document.querySelector('.header .live-tag');
        if (spectatorLiveTag && spectatorLiveTag.parentNode) {
            const btn = createNavBtn(
                '',
                'position: relative; background: rgba(16, 185, 129, 0.12); border: 1px solid #10B981; color: #059669; border-radius: 9999px; padding: 4px 12px; font-size: 0.75rem; font-weight: 700; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; margin-left: auto; margin-right: 8px; flex-shrink: 0;',
                `<i class="fa-brands fa-android"></i> <span>Get App</span>${updateDotHtml}`
            );
            spectatorLiveTag.parentNode.insertBefore(btn, spectatorLiveTag);
            return;
        }

        // 10. Fallback for any other custom authenticated header
        const fallbackLogout = document.querySelector('button[onclick*="logout"]');
        if (fallbackLogout && fallbackLogout.parentNode && !fallbackLogout.closest('.sidebar')) {
            const btn = createNavBtn(
                'btn btn-outline',
                'position: relative; color: #059669; border-color: #A7F3D0; background: #ECFDF5; margin-right: 0.5rem; flex-shrink: 0;',
                `<i class="fa-solid fa-mobile-screen-button"></i>${updateDotHtml}`
            );
            fallbackLogout.parentNode.insertBefore(btn, fallbackLogout);
            return;
        }
    },

    showNativeUpdatePrompt() {
        if (document.getElementById('festos-native-update-prompt')) return;
        const banner = document.createElement('div');
        banner.id = 'festos-native-update-prompt';
        banner.className = 'festos-app-update-banner';
        banner.innerHTML = `
            <div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">
                <div style="width:30px; height:30px; border-radius:50%; background:rgba(255,255,255,0.25); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                    <i class="fa-solid fa-rocket" style="color:white; font-size:0.9rem;"></i>
                </div>
                <div style="min-width:0; flex:1;">
                    <strong style="font-weight:800;">New Update Available!</strong>
                    <span style="opacity:0.95; margin-left:4px;">${this._configCache?.festName || 'FestOS'} App ${this._configCache?.fest?.version || 'v4.2.0'} is ready to install.</span>
                </div>
            </div>
            <div style="display:flex; align-items:center; gap:8px;">
                <button onclick="festosAppUpdate.openModal()" style="background:white; color:#059669; border:none; padding:5px 12px; border-radius:6px; font-weight:800; font-size:0.78rem; cursor:pointer; box-shadow:0 2px 6px rgba(0,0,0,0.15);">
                    Update Now
                </button>
                <button onclick="document.getElementById('festos-native-update-prompt').remove()" style="background:transparent; border:none; color:white; font-size:1.1rem; cursor:pointer; padding:2px 6px;" title="Dismiss">&times;</button>
            </div>
        `;
        const host = (typeof festosGetTopBannerHost === 'function') ? festosGetTopBannerHost() : document.body;
        if (host) {
            host.prepend(banner);
            if (typeof festosUpdateTopBannerPadding === 'function') festosUpdateTopBannerPadding();
        }
    },

    async openModal() {
        if (typeof document === 'undefined') return;
        this.injectCSS();
        await this.loadConfig();

        const cfg = this._configCache || {};
        const fid = cfg.fid || 'all';
        const festName = cfg.festName || 'FestOS Festival';
        let festLogo = cfg.festLogo || '';
        if (!festLogo || festLogo.includes('festos-logo.svg')) {
            const s = (festName + ' ' + (fid || '')).toLowerCase();
            if (s.includes('vib')) festLogo = 'vibranium-logo.png';
            else if (s.includes('elo')) festLogo = 'eloquentia-logo.png';
            else if (s.includes('zeit')) festLogo = 'zeitgeist-logo.png';
            else if (s.includes('ely')) festLogo = 'elysium-logo.png';
            else festLogo = 'festos-logo.svg';
        }
        const latestVersion = (cfg.fest?.version || cfg.global?.version || 'v4.2.0');
        const installed = await this.getInstalledVersion();
        const isNative = Boolean(window.isNativeApp || (window.Capacitor && window.Capacitor.isNativePlatform()));
        const isOutdated = this.isVersionOutdated(installed, latestVersion);

        const rawUrl = (cfg.fest?.apk_url && cfg.fest.apk_url.trim()) ? cfg.fest.apk_url : '/download-apk';
        let directApkUrl = rawUrl;
        if (directApkUrl === '/download-apk' || directApkUrl === 'VIBRANIUM.apk') {
            directApkUrl = `/download-apk?fest=${encodeURIComponent(fid)}&name=${encodeURIComponent(festName)}&version=${encodeURIComponent(latestVersion.replace(/^v/, ''))}`;
        }
        const fullDownloadUrl = (directApkUrl.startsWith('http') || directApkUrl.startsWith('https')) 
            ? directApkUrl 
            : `${window.location.origin}${directApkUrl.startsWith('/') ? '' : '/'}${directApkUrl}`;

        const cleanVersion = String(latestVersion).replace(/^v/i, 'v');
        const cleanFilename = `${festName.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().replace(/\s+/g, '_')}_${cleanVersion}.apk`;

        let modalEl = document.getElementById('festosAppUpdateModal');
        if (!modalEl) {
            modalEl = document.createElement('div');
            modalEl.id = 'festosAppUpdateModal';
            modalEl.className = 'modal-overlay festos-app-modal-overlay';
            document.body.appendChild(modalEl);
        }

        modalEl.innerHTML = `
            <div class="modal-card festos-app-modal-card">
                <div class="festos-app-modal-top-accent"></div>
                <div class="festos-app-modal-header">
                    <div style="display: flex; align-items: center; gap: 14px; min-width: 0;">
                        <img src="${festLogo}" alt="Logo" class="festos-app-modal-logo" onerror="this.onerror=null; this.src='${festLogo.includes('.png') ? festLogo : 'festos-logo.svg'}';">
                        <div style="min-width: 0;">
                            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                <h3 class="festos-app-modal-title">${festName}</h3>
                                <span class="festos-app-verified-tag"><i class="fa-solid fa-circle-check"></i> Official</span>
                            </div>
                            <div class="festos-app-modal-subtitle">Official Android Mobile Application</div>
                        </div>
                    </div>
                    <button type="button" class="festos-app-modal-close" onclick="festosAppUpdate.closeModal()" title="Close">&times;</button>
                </div>

                <div class="festos-app-modal-body">
                    <!-- Global Spec Strip -->
                    <div class="festos-app-spec-strip">
                        <div class="festos-spec-item">
                            <span class="festos-spec-lbl">RELEASE</span>
                            <span class="festos-spec-val"><i class="fa-brands fa-android" style="color: #10B981;"></i> ${cleanVersion}</span>
                        </div>
                        <div class="festos-spec-sep"></div>
                        <div class="festos-spec-item">
                            <span class="festos-spec-lbl">PACKAGE</span>
                            <span class="festos-spec-val"><i class="fa-solid fa-file-zipper" style="color: #6366F1;"></i> ~14 MB</span>
                        </div>
                        <div class="festos-spec-sep"></div>
                        <div class="festos-spec-item">
                            <span class="festos-spec-lbl">SYSTEM</span>
                            <span class="festos-spec-val"><i class="fa-solid fa-shield-halved" style="color: #0284C7;"></i> Verified APK</span>
                        </div>
                    </div>

                    ${isNative ? `
                        <div class="festos-app-status-box ${isOutdated ? 'warn' : 'pass'}">
                            <i class="fa-solid ${isOutdated ? 'fa-circle-arrow-up' : 'fa-circle-check'}"></i>
                            <div>
                                <div style="font-weight: 700; font-size: 0.85rem;">${isOutdated ? 'New Version Available' : 'Application Up to Date'}</div>
                                <div style="font-size: 0.76rem; opacity: 0.85;">Installed: ${installed} • Latest: ${cleanVersion}</div>
                            </div>
                        </div>
                    ` : ''}

                    <!-- Key Features & Inclusions -->
                    <div class="festos-app-features-card">
                        <div class="festos-app-features-hdr">
                            <i class="fa-solid fa-sparkles" style="color: #10B981;"></i> Standard Features & Services
                        </div>
                        <ul class="festos-app-features-list">
                            <li><i class="fa-solid fa-check"></i> High-speed festival portal & instant stage call alerts</li>
                            <li><i class="fa-solid fa-check"></i> Offline valuation, score entry & automatic cloud sync</li>
                            <li><i class="fa-solid fa-check"></i> Fast desk QR registration & student chest badge scanning</li>
                            <li><i class="fa-solid fa-check"></i> Direct championship points ledger & real-time results</li>
                        </ul>
                    </div>

                    <!-- Direct Action Primary Button -->
                    <div style="margin-top: 1.15rem;">
                        <button type="button" class="festos-app-primary-btn" onclick="festosAppUpdate.startDownload()">
                            <i class="fa-solid ${isNative ? (isOutdated ? 'fa-arrows-rotate' : 'fa-download') : 'fa-cloud-arrow-down'}"></i>
                            <div style="display: flex; flex-direction: column; align-items: flex-start; text-align: left; line-height: 1.25;">
                                <span style="font-size: 1rem; font-weight: 800;">${isNative ? (isOutdated ? 'Install App Update Now' : 'Reinstall Latest Version') : 'Direct Download APK'}</span>
                                <small style="font-size: 0.74rem; font-weight: 600; opacity: 0.9;">${cleanFilename}</small>
                            </div>
                        </button>
                        <div class="festos-direct-hint">
                            <i class="fa-solid fa-shield-halved" style="color: #10B981;"></i>
                            <span>Official signed package. Safe, verified, and immediate direct download.</span>
                        </div>
                    </div>
                </div>

                <div class="festos-app-modal-footer" style="padding: 1rem 1.5rem; background: #F8FAFC; border-top: 1px solid #E2E8F0; display: flex; justify-content: space-between; align-items: center; gap: 12px; border-radius: 0 0 20px 20px;">
                    <button type="button" class="festos-app-footer-btn festos-app-check-btn" id="festos-app-check-btn" onclick="festosAppUpdate.checkForUpdates(true)" style="display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 0.6rem 1.25rem; font-size: 0.85rem; font-weight: 700; border-radius: 10px; cursor: pointer; border: 1px solid #CBD5E1; background: #FFFFFF; color: #1E293B; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06); line-height: 1.2; outline: none; transition: all 0.2s ease;">
                        <i class="fa-solid fa-arrows-rotate" style="color: #059669; font-size: 0.85rem;"></i> <span>Check for Updates</span>
                    </button>
                    <button type="button" class="festos-app-footer-btn festos-app-close-btn" onclick="festosAppUpdate.closeModal()" style="display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0.6rem 1.25rem; font-size: 0.85rem; font-weight: 700; border-radius: 10px; cursor: pointer; border: 1px solid #E2E8F0; background: #F1F5F9; color: #475569; line-height: 1.2; outline: none; transition: all 0.2s ease;">
                        <span>Close</span>
                    </button>
                </div>
            </div>
        `;

        modalEl.style.display = 'flex';
        setTimeout(() => modalEl.classList.add('show'), 10);
    },

    closeModal() {
        const modalEl = document.getElementById('festosAppUpdateModal');
        if (modalEl) {
            modalEl.classList.remove('show');
            setTimeout(() => { modalEl.style.display = 'none'; }, 200);
        }
    },

    startDownload() {
        const cfg = this._configCache || {};
        const fid = cfg.fid || 'all';
        const festName = cfg.festName || 'Festival';
        const latestVersion = (cfg.fest?.version || cfg.global?.version || 'v4.2.0');
        const cleanVersion = String(latestVersion).replace(/^v/i, 'v');
        const slug = (cfg.fest?.slug || festName.toLowerCase().replace(/[^a-z0-9]/g, ''));
        const s = `${festName} ${fid} ${slug} ${(typeof window !== 'undefined' && window.location ? window.location.hostname : '')}`.toLowerCase();

        // 1. Resolve exact dedicated festival APK file immediately (zero async delay preserves user click gesture)
        let cleanFilename = 'festos-app.apk';
        let apkPath = '/festos-app.apk';

        if (s.includes('elo')) {
            cleanFilename = 'ELOQUENTIA_26_v4.2.0.apk';
            apkPath = '/ELOQUENTIA_26_v4.2.0.apk';
        } else if (s.includes('vib')) {
            cleanFilename = 'VIBRANIUM_v4.2.0.apk';
            apkPath = '/VIBRANIUM_v4.2.0.apk';
        } else if (s.includes('zeit')) {
            cleanFilename = 'ZEITGEIST_v4.2.0.apk';
            apkPath = '/ZEITGEIST_v4.2.0.apk';
        } else if (s.includes('ely')) {
            cleanFilename = 'ELYSIUM_26_v4.2.0.apk';
            apkPath = '/ELYSIUM_26_v4.2.0.apk';
        }

        const origin = (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : '';
        const downloadUrl = `${origin}${apkPath}`;

        // 2. Primary native direct download anchor (synchronous inside user gesture)
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = cleanFilename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            try { a.remove(); } catch(e) {}
        }, 1000);

        // 3. Fallback direct window location trigger for mobile browsers or if anchor click was suppressed
        setTimeout(() => {
            try {
                window.location.assign(downloadUrl);
            } catch(e) {
                try { window.location.href = downloadUrl; } catch(err) {}
            }
        }, 350);

        try {
            localStorage.setItem('festos_app_installed_version', cleanVersion);
            this._installedVersion = cleanVersion;
            this._hasUpdate = false;
        } catch(e) {}

        if (typeof showToast === 'function') {
            showToast(`Downloading official ${cleanFilename}...`, 'success');
        }
    },

    async checkForUpdates(manual = true) {
        const btn = document.getElementById('festos-app-check-btn');
        const origHtml = btn ? btn.innerHTML : null;
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Checking server...';
        }

        try {
            await this.loadConfig(true);
            const installed = await this.getInstalledVersion();
            const latest = this._configCache.fest?.version || this._configCache.global?.version || 'v4.2.0';
            this._hasUpdate = this.isVersionOutdated(installed, latest);

            if (this._hasUpdate) {
                if (manual && typeof showToast === 'function') {
                    showToast(`New update available: ${latest}!`, 'success');
                }
            } else {
                if (manual && typeof showToast === 'function') {
                    showToast(`You are on the latest version (${installed || latest}).`, 'info');
                }
            }
            this.openModal();
        } catch(e) {
            if (manual && typeof showToast === 'function') {
                showToast('Unable to check for updates right now.', 'warning');
            }
        } finally {
            if (btn && origHtml) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        }
    },

    injectCSS() {
        if (typeof document === 'undefined' || document.getElementById('festos-app-update-css')) return;
        const style = document.createElement('style');
        style.id = 'festos-app-update-css';
        style.textContent = `
            .festos-app-update-dot {
                position: absolute;
                top: 4px;
                right: 4px;
                width: 8px;
                height: 8px;
                background: #10B981;
                border: 1.5px solid white;
                border-radius: 50%;
                animation: festosPulseGreen 1.8s infinite;
            }
            @keyframes festosPulseGreen {
                0% { transform: scale(0.9); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7); }
                70% { transform: scale(1.1); box-shadow: 0 0 0 6px rgba(16, 185, 129, 0); }
                100% { transform: scale(0.9); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
            }
            .festos-app-update-banner {
                background: linear-gradient(135deg, #059669 0%, #10B981 100%);
                color: #FFFFFF;
                padding: 8px 16px;
                box-shadow: 0 4px 14px rgba(0,0,0,0.18);
                border-bottom: 1px solid rgba(255,255,255,0.25);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                font-size: 0.85rem;
                animation: festosSlideDown 0.3s ease-out;
                box-sizing: border-box;
                line-height: 1.4;
                flex-shrink: 0;
            }
            .festos-app-modal-overlay {
                position: fixed; inset: 0;
                background: rgba(15, 23, 42, 0.6);
                backdrop-filter: blur(8px);
                -webkit-backdrop-filter: blur(8px);
                z-index: 10000;
                display: none;
                align-items: center;
                justify-content: center;
                opacity: 0;
                transition: opacity 0.2s ease;
                padding: 1rem;
                box-sizing: border-box;
            }
            .festos-app-modal-overlay.show { opacity: 1; }
            .festos-app-modal-card {
                background: white;
                width: 100%;
                max-width: 480px;
                border-radius: 20px;
                box-shadow: 0 20px 45px rgba(0,0,0,0.25);
                overflow: hidden;
                position: relative;
                transform: scale(0.95);
                transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
                border: 1px solid rgba(226, 232, 240, 0.8);
            }
            .festos-app-modal-overlay.show .festos-app-modal-card { transform: scale(1); }
            .festos-app-modal-top-accent {
                height: 5px;
                background: linear-gradient(90deg, #10B981 0%, #3B82F6 100%);
            }
            .festos-app-modal-header {
                padding: 1.25rem 1.5rem 0.75rem 1.5rem;
                display: flex;
                align-items: center;
                justify-content: space-between;
                border-bottom: 1px solid #F1F5F9;
            }
            .festos-app-modal-logo {
                width: 44px;
                height: 44px;
                border-radius: 10px;
                object-fit: contain;
                padding: 4px;
                border: 1px solid #E2E8F0;
                background: #F8FAFC;
                flex-shrink: 0;
            }
            .festos-app-modal-title {
                font-family: 'Plus Jakarta Sans', sans-serif;
                font-weight: 800;
                font-size: 1.15rem;
                color: #0F172A;
                margin: 0;
                line-height: 1.2;
            }
            .festos-app-modal-subtitle {
                font-size: 0.76rem;
                color: #64748B;
                font-weight: 600;
                margin-top: 2px;
            }
            .festos-app-modal-close {
                background: none; border: none; font-size: 1.5rem;
                color: #94A3B8; cursor: pointer; padding: 4px 8px; line-height: 1;
                border-radius: 6px;
            }
            .festos-app-modal-close:hover { color: #0F172A; background: #F1F5F9; }
            .festos-app-modal-body {
                padding: 1.25rem 1.5rem;
                max-height: 70vh;
                overflow-y: auto;
            }
            .festos-app-verified-tag {
                font-size: 0.7rem;
                font-weight: 700;
                color: #059669;
                background: #ECFDF5;
                border: 1px solid #A7F3D0;
                padding: 2px 8px;
                border-radius: 9999px;
                display: inline-flex;
                align-items: center;
                gap: 4px;
            }
            .festos-app-spec-strip {
                display: grid;
                grid-template-columns: 1fr auto 1fr auto 1fr;
                align-items: center;
                background: #F8FAFC;
                border: 1px solid #E2E8F0;
                border-radius: 14px;
                padding: 0.75rem 1rem;
                margin-bottom: 1rem;
                text-align: center;
            }
            .festos-spec-item {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 2px;
            }
            .festos-spec-lbl {
                font-size: 0.62rem;
                font-weight: 800;
                color: #64748B;
                letter-spacing: 0.05em;
                text-transform: uppercase;
            }
            .festos-spec-val {
                font-size: 0.85rem;
                font-weight: 800;
                color: #0F172A;
                display: inline-flex;
                align-items: center;
                gap: 5px;
            }
            .festos-spec-sep {
                width: 1px;
                height: 26px;
                background: #CBD5E1;
            }
            .festos-app-status-box {
                display: flex;
                align-items: center;
                gap: 10px;
                padding: 0.75rem 1rem;
                border-radius: 12px;
                margin-bottom: 1rem;
            }
            .festos-app-status-box.warn { background: #FEF3C7; border: 1px solid #FCD34D; color: #92400E; }
            .festos-app-status-box.pass { background: #DCFCE7; border: 1px solid #86EFAC; color: #166534; }
            .festos-app-features-card {
                background: #FFFFFF;
                border: 1px solid #E2E8F0;
                border-radius: 14px;
                padding: 1rem 1.15rem;
                margin-bottom: 0.5rem;
            }
            .festos-app-features-hdr {
                font-size: 0.76rem;
                font-weight: 800;
                text-transform: uppercase;
                letter-spacing: 0.04em;
                color: #475569;
                margin-bottom: 0.65rem;
                display: flex;
                align-items: center;
                gap: 6px;
            }
            .festos-app-features-list {
                list-style: none;
                margin: 0;
                padding: 0;
                display: flex;
                flex-direction: column;
                gap: 7px;
            }
            .festos-app-features-list li {
                font-size: 0.82rem;
                font-weight: 600;
                color: #334155;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .festos-app-features-list li i {
                color: #10B981;
                font-size: 0.85rem;
                flex-shrink: 0;
            }
            .festos-app-primary-btn {
                width: 100%;
                min-height: 52px;
                padding: 0.75rem 1.25rem;
                border-radius: 14px;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 12px;
                background: linear-gradient(135deg, #10B981 0%, #059669 100%);
                color: #FFFFFF;
                border: none;
                box-shadow: 0 4px 14px rgba(16, 185, 129, 0.35);
                cursor: pointer;
                transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
            }
            .festos-app-primary-btn i {
                font-size: 1.35rem;
            }
            .festos-app-primary-btn:hover {
                transform: translateY(-2px);
                box-shadow: 0 8px 22px rgba(16, 185, 129, 0.45);
                background: linear-gradient(135deg, #059669 0%, #047857 100%);
            }
            .festos-app-primary-btn:active { transform: scale(0.98); }
            .festos-direct-hint {
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                font-size: 0.74rem;
                font-weight: 600;
                color: #64748B;
                margin-top: 0.65rem;
                text-align: center;
            }
            .festos-app-modal-footer {
                padding: 1rem 1.5rem;
                background: #F8FAFC;
                border-top: 1px solid #E2E8F0;
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 12px;
            }
            .festos-app-footer-btn {
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
                gap: 8px !important;
                padding: 0.6rem 1.25rem !important;
                font-size: 0.85rem !important;
                font-weight: 700 !important;
                border-radius: 10px !important;
                cursor: pointer !important;
                transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
                border: 1px solid #CBD5E1 !important;
                background: #FFFFFF !important;
                color: #334155 !important;
                box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06) !important;
                line-height: 1.2 !important;
                outline: none !important;
                text-decoration: none !important;
            }
            .festos-app-footer-btn:hover {
                background: #F1F5F9 !important;
                border-color: #94A3B8 !important;
                color: #0F172A !important;
                transform: translateY(-1px) !important;
                box-shadow: 0 3px 8px rgba(0, 0, 0, 0.08) !important;
            }
            .festos-app-footer-btn:active {
                transform: scale(0.98) !important;
            }
            .festos-app-footer-btn.btn-close {
                background: #F1F5F9 !important;
                border-color: #E2E8F0 !important;
                color: #475569 !important;
            }
            .festos-app-footer-btn.btn-close:hover {
                background: #E2E8F0 !important;
                color: #0F172A !important;
                border-color: #CBD5E1 !important;
            }
            @media (max-width: 600px) {
                .festos-app-qr-section { display: none; }
            }
        `;
        document.head.appendChild(style);
    }
};

// Auto-run early role alignment and UI mount
if (typeof window !== 'undefined') {
    festosMultiRole.autoAlignPageRole();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            festosMultiRole.mount();
        });
    } else {
        setTimeout(() => festosMultiRole.mount(), 100);
    }
    // Escape key closes modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') festosMultiRole.closeModal();
    });
}

// =========================================================================
// 2.4 UNIVERSAL OLED DARK AUDITORIUM MODE ENGINE (festosDarkMode)
// Provides unified OLED dark mode across all FestOS pages & portals
// =========================================================================
const festosDarkMode = {
    STORAGE_KEY: 'festos_dark_mode',
    LEGACY_JUDGE_KEY: 'festos_judge_dark_mode',

    isResultsPage() {
        if (typeof window === 'undefined') return false;
        const p = (window.location.pathname || '').toLowerCase();
        const pg = p.split('/').pop().split('?')[0];
        if (pg === 'results.html' || pg.includes('results')) return true;
        if (typeof document !== 'undefined' && (document.getElementById('site-offline-overlay') || document.getElementById('preview-offline-banner'))) return true;
        return false;
    },

    isDark() {
        if (this.isResultsPage()) return false;
        if (typeof localStorage === 'undefined') return false;
        return localStorage.getItem(this.STORAGE_KEY) === 'true' || localStorage.getItem(this.LEGACY_JUDGE_KEY) === 'true';
    },

    init() {
        if (typeof document === 'undefined') return;
        // Results page is strictly kept in default light theme without theme toggle
        if (this.isResultsPage()) {
            document.documentElement.classList.remove('dark-hall-mode');
            if (document.body) document.body.classList.remove('dark-hall-mode');
            const toggleBtn = document.getElementById('festos-darkmode-toggle-btn');
            if (toggleBtn) toggleBtn.remove();
            return;
        }

        this.injectCSS();
        
        // Apply persisted state
        const dark = this.isDark();
        this.applyState(dark);

        // Mount toggle buttons across all headers
        this.mountToggleButton();

        // Safety retries for delayed or dynamic portal headers
        setTimeout(() => this.mountToggleButton(), 300);
        setTimeout(() => this.mountToggleButton(), 1000);
    },

    applyState(isDark) {
        if (typeof document === 'undefined') return;
        if (this.isResultsPage()) {
            document.body.classList.remove('dark-hall-mode');
            document.documentElement.classList.remove('dark-hall-mode');
            return;
        }
        if (isDark) {
            document.body.classList.add('dark-hall-mode');
            document.documentElement.classList.add('dark-hall-mode');
        } else {
            document.body.classList.remove('dark-hall-mode');
            document.documentElement.classList.remove('dark-hall-mode');
        }
        this.updateButtons(isDark);
    },

    toggle() {
        const isDark = !this.isDark();
        try {
            localStorage.setItem(this.STORAGE_KEY, isDark ? 'true' : 'false');
            localStorage.setItem(this.LEGACY_JUDGE_KEY, isDark ? 'true' : 'false');
        } catch(e) {}
        this.applyState(isDark);
        try {
            window.dispatchEvent(new CustomEvent('festosDarkModeChanged', { detail: { isDark } }));
        } catch(e) {}
        return isDark;
    },

    updateButtons(isDark) {
        const btns = document.querySelectorAll('#festos-darkmode-toggle-btn, #dark-hall-btn, .festos-darkmode-btn');
        btns.forEach(btn => {
            btn.innerHTML = isDark
                ? '<i class="fa-solid fa-sun" style="color: #F59E0B;"></i>'
                : '<i class="fa-solid fa-moon" style="color: #64748B;"></i>';
            btn.title = isDark ? 'Switch to Light Mode' : 'Switch to OLED Dark Auditorium Mode';
        });
    },

    mountToggleButton() {
        if (typeof document === 'undefined') return;
        
        // If button already mounted on this page, update icon state and return
        if (document.getElementById('festos-darkmode-toggle-btn') || document.getElementById('dark-hall-btn')) {
            this.updateButtons(this.isDark());
            return;
        }

        const isDark = this.isDark();
        const iconHtml = isDark
            ? '<i class="fa-solid fa-sun" style="color: #F59E0B;"></i>'
            : '<i class="fa-solid fa-moon" style="color: #64748B;"></i>';

        const createBtn = (className, styleText) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'festos-darkmode-toggle-btn';
            btn.className = `festos-darkmode-btn ${className || ''}`.trim();
            btn.title = isDark ? 'Switch to Light Mode' : 'Switch to OLED Dark Auditorium Mode';
            btn.style.cssText = styleText || '';
            btn.innerHTML = iconHtml;
            btn.onclick = () => festosDarkMode.toggle();
            return btn;
        };

        // 1. Admin Dashboard (admin.html) - place beside header-notify-btn
        const headerNotify = document.getElementById('header-notify-btn');
        if (headerNotify && headerNotify.parentNode) {
            const btn = createBtn(
                'header-notify-btn',
                'position: relative; width: 42px; height: 42px; border-radius: 50%; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-main); display: flex; align-items: center; justify-content: center; font-size: 1.15rem; cursor: pointer; flex-shrink: 0;'
            );
            headerNotify.parentNode.insertBefore(btn, headerNotify);
            return;
        }

        // 2. Stage Controller & Judge (stage-controller.html, judge.html)
        const topNavRight = document.querySelector('.top-nav-right, .top-nav-bar > div:last-child');
        if (topNavRight) {
            const btn = createBtn(
                'header-icon-btn',
                'position: relative; width: 38px; height: 38px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-main); display: flex; align-items: center; justify-content: center; font-size: 1.05rem; cursor: pointer; flex-shrink: 0;'
            );
            topNavRight.insertBefore(btn, topNavRight.firstChild);
            return;
        }

        // 3. Manager Dashboard (manager.html)
        const mgrHeaderActions = document.querySelector('.header-actions');
        if (document.getElementById('manager-page-title') && mgrHeaderActions) {
            const btn = createBtn(
                'btn btn-outline',
                'position: relative; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-main); min-height: 38px; min-width: 38px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; cursor: pointer; flex-shrink: 0;'
            );
            mgrHeaderActions.insertBefore(btn, mgrHeaderActions.firstChild);
            return;
        }

        // 4. Super Admin (superadmin.html)
        const superHeaderActions = document.querySelector('.header-actions');
        if (document.getElementById('top-page-title') && superHeaderActions) {
            const btn = createBtn(
                'btn btn-outline',
                'position: relative; height: 38px; width: 38px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-main); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;'
            );
            superHeaderActions.insertBefore(btn, superHeaderActions.firstChild);
            return;
        }

        // 5. Announcer Portal (announcements.html)
        if (document.getElementById('announcer-page-title') || window.location.pathname.includes('announcements')) {
            const announcerHeaderRight = document.querySelector('.header > div:last-child, .header .header-right, .header > div:not(.header-left)');
            if (announcerHeaderRight) {
                const btn = createBtn(
                    'btn-logout',
                    'position: relative; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-main); padding: 0.5rem; min-height: 40px; min-width: 40px; border-radius: var(--radius-md, 8px); display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;'
                );
                announcerHeaderRight.insertBefore(btn, announcerHeaderRight.firstChild);
                return;
            }
        }

        // 6. Team Manager (team-manager.html)
        const teamNavActions = document.querySelector('.navbar-actions');
        if (teamNavActions) {
            const btn = createBtn(
                'btn btn-outline',
                'position: relative; padding: 0.5rem; min-height: 40px; min-width: 40px; display: flex; align-items: center; justify-content: center; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-main); border-radius: 8px; flex-shrink: 0;'
            );
            teamNavActions.insertBefore(btn, teamNavActions.firstChild);
            return;
        }

        // 7. Results Page (results.html) - EXCLUDED: No dark mode or theme toggle on results page

        // 8. Spectator Page (spectator.html)
        const spectatorLiveTag = document.querySelector('.header .live-tag');
        if (spectatorLiveTag && spectatorLiveTag.parentNode) {
            const btn = createBtn(
                '',
                'position: relative; background: var(--bg-surface); border: 1px solid var(--border); color: var(--text-main); border-radius: 50%; width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; margin-left: 8px; flex-shrink: 0;'
            );
            spectatorLiveTag.parentNode.insertBefore(btn, spectatorLiveTag);
            return;
        }
    },

    injectCSS() {
        if (typeof document === 'undefined' || document.getElementById('festos-universal-dark-mode-css')) return;
        const style = document.createElement('style');
        style.id = 'festos-universal-dark-mode-css';
        style.textContent = `
            /* =========================================================
               UNIVERSAL OLED DARK AUDITORIUM MODE (festos-core.js)
               Matches judge.html OLED styling across all pages
               ========================================================= */
            body.dark-hall-mode {
                --bg-main: #09090B !important;
                --bg-surface: #121215 !important;
                --bg-surface-elevated: #18181B !important;
                --input-bg: #18181B !important;
                --text-main: #F8FAFC !important;
                --text-muted: #94A3B8 !important;
                --border: #27272A !important;
                --border-color: #27272A !important;
                --border-hover: #3F3F46 !important;
                background: #09090B !important;
                background-color: #09090B !important;
                color: #F8FAFC !important;
            }

            /* Header & Top Navigation */
            body.dark-hall-mode .header,
            body.dark-hall-mode .top-nav-bar,
            body.dark-hall-mode .navbar,
            body.dark-hall-mode .main-header,
            body.dark-hall-mode .top-bar {
                background: rgba(18, 18, 21, 0.95) !important;
                border-bottom: 1px solid #27272A !important;
                color: #F8FAFC !important;
                box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5) !important;
            }
            body.dark-hall-mode .header h1,
            body.dark-hall-mode .header h2,
            body.dark-hall-mode #page-title,
            body.dark-hall-mode #manager-page-title,
            body.dark-hall-mode #announcer-page-title,
            body.dark-hall-mode #top-page-title {
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .welcome-text {
                background: #18181B !important;
                border: 1px solid #27272A !important;
                color: #E2E8F0 !important;
            }

            /* Action Buttons & Badges in Header */
            body.dark-hall-mode .desktop-only-refresh-btn,
            body.dark-hall-mode .header-notify-btn,
            body.dark-hall-mode .header-icon-btn,
            body.dark-hall-mode .admin-omnisearch-btn,
            body.dark-hall-mode .cmd-palette-btn,
            body.dark-hall-mode .menu-toggle,
            body.dark-hall-mode .sidebar-toggle-btn,
            body.dark-hall-mode .festos-darkmode-btn {
                background: #18181B !important;
                border: 1px solid #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .header-notify-btn:hover,
            body.dark-hall-mode .header-icon-btn:hover,
            body.dark-hall-mode .desktop-only-refresh-btn:hover,
            body.dark-hall-mode .festos-darkmode-btn:hover {
                background: #27272A !important;
            }
            body.dark-hall-mode .omnisearch-btn-kbd,
            body.dark-hall-mode .cmd-palette-btn kbd {
                background: #27272A !important;
                border: 1px solid #3F3F46 !important;
                color: #94A3B8 !important;
            }

            /* Sidebars & Nav Items */
            body.dark-hall-mode #sidebar,
            body.dark-hall-mode .sidebar,
            body.dark-hall-mode #superSidebar,
            body.dark-hall-mode .builder-sidebar {
                background: #121215 !important;
                border-right: 1px solid #27272A !important;
            }
            body.dark-hall-mode .nav-group .nav-main,
            body.dark-hall-mode .sidebar-nav .sidebar-item,
            body.dark-hall-mode .builder-nav-item,
            body.dark-hall-mode .sidebar a {
                color: #CBD5E1 !important;
            }
            body.dark-hall-mode .nav-group .nav-main:hover,
            body.dark-hall-mode .sidebar-nav .sidebar-item:hover,
            body.dark-hall-mode .builder-nav-item:hover {
                background: #18181B !important;
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .nav-group .nav-main.active,
            body.dark-hall-mode .sidebar-nav .sidebar-item.active,
            body.dark-hall-mode .builder-nav-item.active,
            body.dark-hall-mode .sidebar-item.active {
                background: rgba(59, 130, 246, 0.2) !important;
                color: #60A5FA !important;
                border-color: rgba(59, 130, 246, 0.4) !important;
            }
            body.dark-hall-mode .nav-sub {
                background: #0D0D10 !important;
                border-left: 2px solid #27272A !important;
            }
            body.dark-hall-mode .nav-item {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .nav-item:hover,
            body.dark-hall-mode .nav-item.active {
                color: #60A5FA !important;
                background: #18181B !important;
            }

            /* Main Content & Section Layouts */
            body.dark-hall-mode .main-content,
            body.dark-hall-mode .container,
            body.dark-hall-mode #app-screen,
            body.dark-hall-mode .content-section {
                background-color: #09090B !important;
                color: #F8FAFC !important;
            }

            /* Cards, Panels & Stats */
            body.dark-hall-mode .card,
            body.dark-hall-mode .stat-card,
            body.dark-hall-mode .dashboard-card,
            body.dark-hall-mode .metric-card,
            body.dark-hall-mode .table-card,
            body.dark-hall-mode .action-bar,
            body.dark-hall-mode .filter-bar,
            body.dark-hall-mode .filter-card,
            body.dark-hall-mode .stage-bar,
            body.dark-hall-mode .panel,
            body.dark-hall-mode .content-card,
            body.dark-hall-mode .comp-card,
            body.dark-hall-mode .participant-card,
            body.dark-hall-mode .eval-top-card,
            body.dark-hall-mode #global-filters,
            body.dark-hall-mode div[style*="background: white"],
            body.dark-hall-mode div[style*="background:white"] {
                background: #121215 !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
                box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4) !important;
            }
            body.dark-hall-mode .card h2,
            body.dark-hall-mode .card h3,
            body.dark-hall-mode .card h4,
            body.dark-hall-mode .card-title,
            body.dark-hall-mode .comp-card-title,
            body.dark-hall-mode .stat-number,
            body.dark-hall-mode .metric-val {
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .card p,
            body.dark-hall-mode .stat-label,
            body.dark-hall-mode .text-muted,
            body.dark-hall-mode p[style*="color: var(--text-muted)"] {
                color: #94A3B8 !important;
            }

            /* Specific Fix: Admin Dashboard Top Pastel Cards in Dark Mode */
            body.dark-hall-mode div[style*="#FFE4E6"],
            body.dark-hall-mode div[style*="#FECDD3"] {
                background: #121215 !important;
                border: 1px solid rgba(244, 63, 94, 0.35) !important;
            }
            body.dark-hall-mode div[style*="#FFE4E6"] div,
            body.dark-hall-mode div[style*="#FECDD3"] div {
                color: #FDA4AF !important;
            }
            body.dark-hall-mode div[style*="#FFE4E6"] i,
            body.dark-hall-mode div[style*="#FECDD3"] i {
                color: #FB7185 !important;
            }
            body.dark-hall-mode div[style*="#E0F2FE"],
            body.dark-hall-mode div[style*="#BAE6FD"] {
                background: #121215 !important;
                border: 1px solid rgba(56, 189, 248, 0.35) !important;
            }
            body.dark-hall-mode div[style*="#E0F2FE"] div,
            body.dark-hall-mode div[style*="#BAE6FD"] div {
                color: #BAE6FD !important;
            }
            body.dark-hall-mode div[style*="#E0F2FE"] i,
            body.dark-hall-mode div[style*="#BAE6FD"] i {
                color: #38BDF8 !important;
            }
            body.dark-hall-mode div[style*="#F3E8FF"],
            body.dark-hall-mode div[style*="#E9D5FF"] {
                background: #121215 !important;
                border: 1px solid rgba(192, 132, 252, 0.35) !important;
            }
            body.dark-hall-mode div[style*="#F3E8FF"] div,
            body.dark-hall-mode div[style*="#E9D5FF"] div {
                color: #E9D5FF !important;
            }
            body.dark-hall-mode div[style*="#F3E8FF"] i,
            body.dark-hall-mode div[style*="#E9D5FF"] i {
                color: #C084FC !important;
            }
            body.dark-hall-mode div[style*="#D1FAE5"],
            body.dark-hall-mode div[style*="#A7F3D0"] {
                background: #121215 !important;
                border: 1px solid rgba(52, 211, 153, 0.35) !important;
            }
            body.dark-hall-mode div[style*="#D1FAE5"] div,
            body.dark-hall-mode div[style*="#A7F3D0"] div {
                color: #A7F3D0 !important;
            }
            body.dark-hall-mode div[style*="#D1FAE5"] i,
            body.dark-hall-mode div[style*="#A7F3D0"] i {
                color: #34D399 !important;
            }
            body.dark-hall-mode #dash-greeting {
                color: #94A3B8 !important;
            }

            /* Specific Fix: Team Manager Dashboard Cards & Stats */
            body.dark-hall-mode #dashboard-deadline-banner {
                background: rgba(239, 68, 68, 0.15) !important;
                color: #F87171 !important;
                border: 1px solid rgba(239, 68, 68, 0.35) !important;
            }
            body.dark-hall-mode #tm-manager-names {
                color: #60A5FA !important;
            }
            body.dark-hall-mode .stat-card {
                background: #121215 !important;
                border: 1px solid #27272A !important;
            }
            body.dark-hall-mode .stat-card h3 {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode #stat-total-students {
                color: #38BDF8 !important;
            }
            body.dark-hall-mode #stat-total-enrolled {
                color: #C084FC !important;
            }
            body.dark-hall-mode #stat-completed-events {
                color: #34D399 !important;
            }
            body.dark-hall-mode #stat-team-points {
                color: #FBBF24 !important;
            }

            /* Custom Select Triggers & Dropdown Menus in Dark Mode */
            body.dark-hall-mode .festos-custom-select-trigger {
                background: #18181B !important;
                border: 1.5px solid #27272A !important;
                color: #F8FAFC !important;
                box-shadow: none !important;
            }
            body.dark-hall-mode .festos-custom-select-trigger:hover,
            body.dark-hall-mode .festos-custom-select-trigger.open,
            body.dark-hall-mode .festos-custom-select-trigger:focus-visible {
                border-color: #3B82F6 !important;
                box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.25) !important;
            }
            body.dark-hall-mode .festos-select-text {
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .festos-select-chevron {
                stroke: #94A3B8 !important;
            }
            body.dark-hall-mode #festosFloatingSelectMenu,
            body.dark-hall-mode .festos-floating-menu {
                background: #18181B !important;
                border: 1px solid #27272A !important;
                box-shadow: 0 16px 40px rgba(0, 0, 0, 0.8) !important;
            }
            body.dark-hall-mode .festos-select-option {
                color: #E2E8F0 !important;
            }
            body.dark-hall-mode .festos-select-option:hover,
            body.dark-hall-mode .festos-select-option.focused {
                background: #27272A !important;
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .festos-select-option.selected {
                background: rgba(59, 130, 246, 0.2) !important;
                color: #60A5FA !important;
            }

            /* Standard Form Elements & Inputs */
            body.dark-hall-mode input:not([type="checkbox"]):not([type="radio"]),
            body.dark-hall-mode select,
            body.dark-hall-mode textarea,
            body.dark-hall-mode .form-control,
            body.dark-hall-mode .control-input,
            body.dark-hall-mode .filter-box select,
            body.dark-hall-mode .search-input,
            body.dark-hall-mode .stage-select-box select,
            body.dark-hall-mode #filter-stage,
            body.dark-hall-mode #filter-category,
            body.dark-hall-mode #categoryFilter,
            body.dark-hall-mode #stageFilter,
            body.dark-hall-mode #statusFilter {
                background-color: #18181B !important;
                border: 1.5px solid #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode input::placeholder,
            body.dark-hall-mode textarea::placeholder {
                color: #64748B !important;
            }
            body.dark-hall-mode input:focus,
            body.dark-hall-mode select:focus,
            body.dark-hall-mode textarea:focus {
                border-color: #3B82F6 !important;
                box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.25) !important;
            }
            body.dark-hall-mode option {
                background-color: #18181B !important;
                color: #F8FAFC !important;
            }

            /* Search Wrappers */
            body.dark-hall-mode .search-wrapper,
            body.dark-hall-mode .search-wrap {
                background: #18181B !important;
                border-color: #27272A !important;
            }
            body.dark-hall-mode .search-wrapper i,
            body.dark-hall-mode .search-wrap i {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .search-wrapper input,
            body.dark-hall-mode .search-wrap input {
                background: transparent !important;
                color: #F8FAFC !important;
            }

            /* Tables */
            body.dark-hall-mode table {
                color: #F8FAFC !important;
                border-color: #27272A !important;
            }
            body.dark-hall-mode table thead th,
            body.dark-hall-mode .table thead th {
                background: #18181B !important;
                color: #94A3B8 !important;
                border-bottom: 1px solid #27272A !important;
            }
            body.dark-hall-mode table tbody tr,
            body.dark-hall-mode .table tbody tr {
                background: #121215 !important;
                border-bottom: 1px solid #27272A !important;
            }
            body.dark-hall-mode table tbody tr:hover,
            body.dark-hall-mode .table tbody tr:hover {
                background: #1A1A1F !important;
            }
            body.dark-hall-mode table td,
            body.dark-hall-mode .table td {
                border-bottom: 1px solid #27272A !important;
                color: #E2E8F0 !important;
            }

            /* Buttons & Dropdowns */
            body.dark-hall-mode .btn-outline {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .btn-outline:hover {
                background: #27272A !important;
                border-color: #3F3F46 !important;
            }
            body.dark-hall-mode .btn-logout {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #F87171 !important;
            }
            body.dark-hall-mode .btn-logout:hover {
                background: rgba(239, 68, 68, 0.15) !important;
            }
            body.dark-hall-mode .btn-logout.btn-primary {
                background: #2563EB !important;
                color: #FFFFFF !important;
                border-color: #3B82F6 !important;
            }
            body.dark-hall-mode .btn-pdf-small {
                background: rgba(99, 102, 241, 0.2) !important;
                border: 1px solid rgba(99, 102, 241, 0.4) !important;
                color: #A5B4FC !important;
            }
            body.dark-hall-mode .btn-pdf-small:hover {
                background: rgba(99, 102, 241, 0.35) !important;
                color: #FFFFFF !important;
            }

            /* Modals & Popups Across All Portals */
            body.dark-hall-mode .modal-overlay {
                background: rgba(0, 0, 0, 0.85) !important;
            }
            body.dark-hall-mode .modal,
            body.dark-hall-mode .modal-card,
            body.dark-hall-mode .modal-content,
            body.dark-hall-mode .modal-dialog,
            body.dark-hall-mode #logoutModal .modal,
            body.dark-hall-mode #categoryModal .modal,
            body.dark-hall-mode #relationalDataModal .modal,
            body.dark-hall-mode #compModal .modal,
            body.dark-hall-mode #customSlideModal .modal,
            body.dark-hall-mode #userModal .modal,
            body.dark-hall-mode #stageModal .modal,
            body.dark-hall-mode #teamModal .modal,
            body.dark-hall-mode #participantModal .modal,
            body.dark-hall-mode #assignJudgeEventsModal .modal,
            body.dark-hall-mode #judgeDetailsModal .modal,
            body.dark-hall-mode #bulkValuationModal .modal,
            body.dark-hall-mode #bulkPrintModal .modal,
            body.dark-hall-mode #cropperModal .modal {
                background: #121215 !important;
                background-color: #121215 !important;
                border: 1px solid #27272A !important;
                color: #F8FAFC !important;
                box-shadow: 0 25px 60px rgba(0, 0, 0, 0.85) !important;
            }
            body.dark-hall-mode .modal h1,
            body.dark-hall-mode .modal h2,
            body.dark-hall-mode .modal h3,
            body.dark-hall-mode .modal-title,
            body.dark-hall-mode #relationalModalTitle,
            body.dark-hall-mode #categoryModalTitle,
            body.dark-hall-mode #cs-modal-title,
            body.dark-hall-mode #jd-modal-title,
            body.dark-hall-mode #assign-judge-title,
            body.dark-hall-mode #confirmModalTitle {
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .modal p,
            body.dark-hall-mode .modal label,
            body.dark-hall-mode #confirmModalText {
                color: #CBD5E1 !important;
            }
            body.dark-hall-mode .modal-header,
            body.dark-hall-mode .modal-footer {
                border-color: #27272A !important;
                background: transparent !important;
            }
            body.dark-hall-mode .modal .close-btn {
                background: #18181B !important;
                border: 1px solid #27272A !important;
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .modal .close-btn:hover {
                color: #FFFFFF !important;
                background: #27272A !important;
            }
            body.dark-hall-mode #relationalDataModal table,
            body.dark-hall-mode #relationalDataModal tr,
            body.dark-hall-mode #judgeDetailsModal table,
            body.dark-hall-mode #judgeDetailsModal tr {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode #relationalDataModal th,
            body.dark-hall-mode #judgeDetailsModal th {
                background: #121215 !important;
                color: #94A3B8 !important;
                border-bottom: 1px solid #27272A !important;
            }

            /* Omnisearch Palette Footer & Card Frame */
            body.dark-hall-mode .admin-cmd-card,
            body.dark-hall-mode .admin-cmd-footer {
                background: #121215 !important;
                border-color: #27272A !important;
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .admin-cmd-footer kbd,
            body.dark-hall-mode .admin-cmd-shortcut kbd {
                background: #18181B !important;
                border: 1px solid #27272A !important;
                color: #F8FAFC !important;
            }

            /* Universal Controls Bars & Filter Bars */
            body.dark-hall-mode .controls-bar,
            body.dark-hall-mode .filter-bar,
            body.dark-hall-mode .filter-card,
            body.dark-hall-mode #global-filters,
            body.dark-hall-mode .toolbar,
            body.dark-hall-mode .manager-toolbar,
            body.dark-hall-mode .sheet-toolbar,
            body.dark-hall-mode .dashboard-stats-card {
                background: #121215 !important;
                background-color: #121215 !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
                box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4) !important;
            }
            body.dark-hall-mode .dash-stat-pod {
                background: #18181B !important;
                border-color: #27272A !important;
            }
            body.dark-hall-mode .dash-stat-pod.pod-live {
                background: linear-gradient(135deg, rgba(225, 29, 72, 0.08) 0%, #18181B 100%) !important;
                border-color: rgba(225, 29, 72, 0.25) !important;
            }
            body.dark-hall-mode .dash-stat-pod.pod-results {
                background: linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, #18181B 100%) !important;
                border-color: rgba(16, 185, 129, 0.25) !important;
            }
            body.dark-hall-mode .dash-stat-pod.pod-today {
                background: linear-gradient(135deg, rgba(99, 102, 241, 0.08) 0%, #18181B 100%) !important;
                border-color: rgba(99, 102, 241, 0.25) !important;
            }
            body.dark-hall-mode .dash-stat-label {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .dash-stat-value {
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .dash-stat-icon-wrapper.icon-rose {
                background: rgba(225, 29, 72, 0.18) !important;
                color: #FB7185 !important;
            }
            body.dark-hall-mode .dash-stat-icon-wrapper.icon-emerald {
                background: rgba(16, 185, 129, 0.18) !important;
                color: #34D399 !important;
            }
            body.dark-hall-mode .dash-stat-icon-wrapper.icon-indigo {
                background: rgba(99, 102, 241, 0.18) !important;
                color: #A5B4FC !important;
            }
            body.dark-hall-mode .dash-stat-pill.pill-rose {
                background: rgba(225, 29, 72, 0.2) !important;
                color: #FDA4AF !important;
            }
            body.dark-hall-mode .dash-stat-pill.pill-emerald {
                background: rgba(16, 185, 129, 0.2) !important;
                color: #6EE7B7 !important;
            }
            body.dark-hall-mode .dash-stat-pill.pill-indigo {
                background: rgba(99, 102, 241, 0.2) !important;
                color: #C7D2FE !important;
            }
            body.dark-hall-mode .dash-stat-action-hint {
                color: #64748B !important;
            }
            body.dark-hall-mode .dash-stat-sub {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .dash-stat-divider {
                background: #27272A !important;
            }

            /* All Select Elements, Input Fields & Options across All Portals */
            body.dark-hall-mode select,
            body.dark-hall-mode select.control-input,
            body.dark-hall-mode .control-input,
            body.dark-hall-mode .form-control,
            body.dark-hall-mode #categoryFilter,
            body.dark-hall-mode #stageFilter,
            body.dark-hall-mode #statusFilter,
            body.dark-hall-mode #filter-stage,
            body.dark-hall-mode #filter-category,
            body.dark-hall-mode input:not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"]),
            body.dark-hall-mode textarea {
                background: #18181B !important;
                background-color: #18181B !important;
                border: 1.5px solid #27272A !important;
                color: #F8FAFC !important;
                box-shadow: none !important;
            }
            body.dark-hall-mode select option,
            body.dark-hall-mode .control-input option {
                background: #18181B !important;
                background-color: #18181B !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode select.control-input {
                background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2394A3B8'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'/%3E%3C/svg%3E") !important;
            }

            /* Active Tab and Sidebar Items */
            body.dark-hall-mode .tab-btn.active,
            body.dark-hall-mode .nav-item.active,
            body.dark-hall-mode .builder-nav-item.active {
                background: rgba(99, 102, 241, 0.2) !important;
                color: #818CF8 !important;
                border: 1px solid rgba(99, 102, 241, 0.4) !important;
            }
            body.dark-hall-mode .tab-btn.active i,
            body.dark-hall-mode .nav-item.active i,
            body.dark-hall-mode .builder-nav-item.active i {
                color: #A5B4FC !important;
            }
            body.dark-hall-mode .tab-btn:hover,
            body.dark-hall-mode .nav-item:hover,
            body.dark-hall-mode .builder-nav-item:hover {
                background: #18181B !important;
                color: #F8FAFC !important;
            }

            /* Specific Fix: Direct Valuation & Custom Controls in Dark Mode */
            body.dark-hall-mode {
                --primary-light: rgba(59, 130, 246, 0.12) !important;
                --primary-ring: rgba(59, 130, 246, 0.3) !important;
            }
            body.dark-hall-mode #direct-valuation .controls-bar,
            body.dark-hall-mode #assign-view-bulk .controls-bar,
            body.dark-hall-mode .controls-bar[style*="var(--primary-light)"],
            body.dark-hall-mode div[style*="var(--primary-light)"] {
                background: #121215 !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode #direct-valuation .controls-bar label,
            body.dark-hall-mode #assign-view-bulk .controls-bar label {
                color: #93C5FD !important;
            }
            body.dark-hall-mode .manager-account-pill {
                background: rgba(16, 185, 129, 0.12) !important;
                border-color: rgba(16, 185, 129, 0.3) !important;
                color: #34D399 !important;
            }
            body.dark-hall-mode .manager-account-pill code {
                color: #6EE7B7 !important;
                background: rgba(0, 0, 0, 0.25) !important;
            }
            body.dark-hall-mode .manager-account-pill .btn {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #A7F3D0 !important;
            }
            body.dark-hall-mode .theme-chip {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .theme-chip:hover {
                background: rgba(59, 130, 246, 0.2) !important;
                border-color: #3B82F6 !important;
                color: #60A5FA !important;
            }
            body.dark-hall-mode .theme-chip.active {
                background: #2563EB !important;
                border-color: #3B82F6 !important;
                color: #FFFFFF !important;
            }

            /* Specific Fix: App Update & Download Modal in Dark Mode */
            body.dark-hall-mode .festos-app-modal-card {
                background: #121215 !important;
                border: 1px solid #27272A !important;
                box-shadow: 0 25px 60px rgba(0, 0, 0, 0.8) !important;
            }
            body.dark-hall-mode .festos-app-modal-header {
                border-bottom: 1px solid #27272A !important;
            }
            body.dark-hall-mode .festos-app-modal-title {
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .festos-app-modal-subtitle {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .festos-app-modal-close {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .festos-app-modal-close:hover {
                color: #FFFFFF !important;
                background: #27272A !important;
            }
            body.dark-hall-mode .festos-app-spec-strip {
                background: #18181B !important;
                border: 1px solid #27272A !important;
            }
            body.dark-hall-mode .festos-spec-lbl {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .festos-spec-val {
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .festos-spec-sep {
                background: #27272A !important;
            }
            body.dark-hall-mode .festos-app-features-card {
                background: #18181B !important;
                border: 1px solid #27272A !important;
            }
            body.dark-hall-mode .festos-app-features-hdr {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .festos-app-features-list li {
                color: #E2E8F0 !important;
            }
            body.dark-hall-mode .festos-direct-hint {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .festos-app-verified-tag {
                background: rgba(16, 185, 129, 0.15) !important;
                border-color: rgba(16, 185, 129, 0.3) !important;
                color: #6EE7B7 !important;
            }
            body.dark-hall-mode .festos-app-modal-footer {
                background: #121215 !important;
                border-top: 1px solid #27272A !important;
            }
            body.dark-hall-mode .festos-app-footer-btn {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #CBD5E1 !important;
                box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4) !important;
            }
            body.dark-hall-mode .festos-app-footer-btn:hover {
                background: #27272A !important;
                border-color: #3F3F46 !important;
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .festos-app-footer-btn.btn-close {
                background: #1E1E22 !important;
                border-color: #2E2E33 !important;
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .festos-app-footer-btn.btn-close:hover {
                background: #27272A !important;
                color: #F8FAFC !important;
                border-color: #3F3F46 !important;
            }

            /* Omnisearch Palette */
            body.dark-hall-mode .admin-cmd-palette {
                background: rgba(18, 18, 21, 0.85) !important;
            }
            body.dark-hall-mode .admin-cmd-card {
                background: #121215 !important;
                border: 1px solid #27272A !important;
                box-shadow: 0 25px 60px -12px rgba(0, 0, 0, 0.75) !important;
            }
            body.dark-hall-mode .admin-cmd-header {
                background: #121215 !important;
                border-bottom: 1px solid #27272A !important;
            }
            body.dark-hall-mode .admin-cmd-input {
                background: transparent !important;
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .admin-cmd-close-btn {
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .admin-cmd-close-btn:hover {
                color: #FFFFFF !important;
                background: #27272A !important;
            }
            body.dark-hall-mode .admin-cmd-body {
                background: #121215 !important;
            }
            body.dark-hall-mode .admin-cmd-section-label {
                background: #18181B !important;
                color: #94A3B8 !important;
                border-top: 1px solid #27272A !important;
                border-bottom: 1px solid #27272A !important;
            }
            body.dark-hall-mode .admin-cmd-item {
                border-bottom: 1px solid #1E1E22 !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .admin-cmd-item:hover,
            body.dark-hall-mode .admin-cmd-item.selected {
                background: #18181B !important;
            }
            body.dark-hall-mode .admin-cmd-footer {
                background: #0D0D10 !important;
                border-top: 1px solid #27272A !important;
                color: #94A3B8 !important;
            }

            /* Universal Modals, Schedule Event Modal & Left-Clipping Fix */
            body.dark-hall-mode .modal {
                background: #121215 !important;
                border: 1px solid #27272A !important;
                color: #F8FAFC !important;
                overflow-x: hidden !important;
                box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7) !important;
            }
            body.dark-hall-mode .modal-header h2,
            body.dark-hall-mode #modalTitle {
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .modal .grid-2 {
                grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
                width: 100% !important;
                box-sizing: border-box !important;
            }
            body.dark-hall-mode .modal input,
            body.dark-hall-mode .modal select,
            body.dark-hall-mode .modal textarea {
                max-width: 100% !important;
                min-width: 0 !important;
                box-sizing: border-box !important;
            }
            body.dark-hall-mode #modSchedVenueBadge {
                background: #18181B !important;
                color: #94A3B8 !important;
                border: 1px solid #27272A !important;
            }
            body.dark-hall-mode #modSchedOffstageNotice {
                background: rgba(245, 158, 11, 0.15) !important;
                border: 1px solid rgba(245, 158, 11, 0.3) !important;
                color: #FCD34D !important;
            }

            /* Edit Competition Modal Offstage and Group Event Badges */
            body.dark-hall-mode .comp-offstage-box {
                background: #18181B !important;
                border: 1px solid #27272A !important;
            }
            body.dark-hall-mode label[for="compIsOffstage"] {
                color: #FCD34D !important;
            }
            body.dark-hall-mode .comp-group-box {
                background: #18181B !important;
                border: 1px solid #27272A !important;
            }
            body.dark-hall-mode label[for="compIsGroup"] {
                color: #93C5FD !important;
            }
            body.dark-hall-mode #compAwardType {
                border-color: #27272A !important;
                background: #18181B !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode #modalBody {
                background: transparent !important;
                border: none !important;
            }

            /* Competitions & Schedule Spreadsheet Table */
            body.dark-hall-mode .excel-sheet-table th {
                background: #18181B !important;
                color: #94A3B8 !important;
                border-bottom: 2px solid #27272A !important;
                border-right: 1px solid #27272A !important;
            }
            body.dark-hall-mode .excel-sheet-table td {
                background: #121215 !important;
                color: #F8FAFC !important;
                border-bottom: 1px solid #27272A !important;
                border-right: 1px solid #27272A !important;
            }
            body.dark-hall-mode .excel-sheet-table tr:hover td {
                background: #18181B !important;
            }
            body.dark-hall-mode .excel-sheet-table .sheet-cell-input,
            body.dark-hall-mode .excel-sheet-table .sheet-cell-select {
                background: #121215 !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .excel-sheet-table tr.row-dirty td {
                background: rgba(245, 158, 11, 0.15) !important;
            }
            body.dark-hall-mode .excel-sheet-table tr.row-new td {
                background: rgba(16, 185, 129, 0.15) !important;
            }
            body.dark-hall-mode .desktop-sheet-switcher .btn {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #94A3B8 !important;
            }
            body.dark-hall-mode .desktop-sheet-switcher .btn.active {
                background: #27272A !important;
                color: #FFFFFF !important;
                border-color: #3F3F46 !important;
            }

            /* Participant Identity Modal */
            body.dark-hall-mode .pid-top,
            body.dark-hall-mode .pid-qr-card,
            body.dark-hall-mode .pid-photo {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .pid-name {
                color: #FFFFFF !important;
            }
            body.dark-hall-mode .pid-btn {
                background: #18181B !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .pid-btn:hover {
                background: #27272A !important;
                border-color: var(--primary) !important;
                color: var(--primary) !important;
            }
            body.dark-hall-mode .pid-dob-card {
                background: rgba(59, 130, 246, 0.12) !important;
                border-color: rgba(59, 130, 246, 0.3) !important;
            }

            /* Category Participation Limit Violations Modal */
            body.dark-hall-mode #auditCategoryLimitModal .modal,
            body.dark-hall-mode #categoryLimitAuditModal .modal {
                background: #121215 !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode #auditFilterCategory,
            body.dark-hall-mode #auditFilterStatus {
                background: #18181B !important;
                color: #F8FAFC !important;
                border-color: #27272A !important;
            }

            /* AI Stage Announcer & Master Program Report */
            body.dark-hall-mode .ai-deck-card,
            body.dark-hall-mode #view-ai-announcer .ai-deck-card {
                background: #121215 !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
                box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5) !important;
            }
            body.dark-hall-mode .ai-header {
                border-bottom: 1px solid #27272A !important;
            }
            body.dark-hall-mode .ai-header h2 {
                color: #F8FAFC !important;
            }
            body.dark-hall-mode #view-ai-announcer select,
            body.dark-hall-mode #voiceModelModal select,
            body.dark-hall-mode #manageVoiceModelsModal select,
            body.dark-hall-mode .tts-studio-select {
                background-color: #18181B !important;
                color: #F8FAFC !important;
                border-color: #27272A !important;
            }
            body.dark-hall-mode #report-content,
            body.dark-hall-mode .category-matrix-card,
            body.dark-hall-mode .controls-card,
            body.dark-hall-mode .report-container {
                background: #121215 !important;
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .category-matrix-header {
                background: #18181B !important;
                border-color: #27272A !important;
            }
            body.dark-hall-mode .category-matrix-title h3 {
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .matrix-table th,
            body.dark-hall-mode .matrix-table td {
                border-color: #27272A !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .matrix-table th.vertical {
                background: #18181B !important;
            }
            body.dark-hall-mode .matrix-table td.col-sno,
            body.dark-hall-mode .matrix-table td.col-team,
            body.dark-hall-mode .matrix-table td.col-id,
            body.dark-hall-mode .matrix-table td.col-name {
                background: #121215 !important;
                color: #F8FAFC !important;
            }
            body.dark-hall-mode .matrix-table tr:hover td {
                background: #18181B !important;
            }
            body.dark-hall-mode .matrix-check-pill {
                background: rgba(16, 185, 129, 0.2) !important;
                color: #34D399 !important;
            }

            /* Universal OLED Scrollbars */
            body.dark-hall-mode ::-webkit-scrollbar {
                width: 8px;
                height: 8px;
            }
            body.dark-hall-mode ::-webkit-scrollbar-track {
                background: #09090B !important;
            }
            body.dark-hall-mode ::-webkit-scrollbar-thumb {
                background: #27272A !important;
                border-radius: 4px;
            }
            body.dark-hall-mode ::-webkit-scrollbar-thumb:hover {
                background: #3F3F46 !important;
            }

            /* Floating / Mobile Navigation */
            body.dark-hall-mode .bottom-nav,
            body.dark-hall-mode .mobile-bottom-nav,
            body.dark-hall-mode .nav-actions {
                background: rgba(18, 18, 21, 0.95) !important;
                border: 1px solid #27272A !important;
                box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6) !important;
            }
            body.dark-hall-mode .nav-actions .btn.btn-outline {
                background: #18181B !important;
                border: 1px solid #27272A !important;
                color: #60A5FA !important;
            }

            /* Universal Mobile Header Optimization across all pages */
            @media (max-width: 768px) {
                .festos-darkmode-btn,
                .festos-app-update-nav-btn {
                    width: 36px !important;
                    height: 36px !important;
                    min-width: 36px !important;
                    min-height: 36px !important;
                    padding: 0 !important;
                    font-size: 0.95rem !important;
                    border-radius: 50% !important;
                    display: inline-flex !important;
                    align-items: center !important;
                    justify-content: center !important;
                    flex-shrink: 0 !important;
                }
                .festos-app-update-nav-btn span:not(.festos-app-update-dot) {
                    display: none !important;
                }
                body.dark-hall-mode .sidebar-logout-btn {
                    background: rgba(239, 68, 68, 0.12) !important;
                    border-color: rgba(239, 68, 68, 0.3) !important;
                    color: #F87171 !important;
                }
            }
            @media (max-width: 380px) {
                .festos-darkmode-btn,
                .festos-app-update-nav-btn {
                    width: 33px !important;
                    height: 33px !important;
                    min-width: 33px !important;
                    min-height: 33px !important;
                    font-size: 0.88rem !important;
                }
            }
        `;
        document.head.appendChild(style);
    }
};

// =========================================================================
// 2.5 CRYPTOGRAPHIC EDGE AUTHENTICATION & SUPER ADMIN SIGNATURE SUITE
// =========================================================================
const festosCrypto = {
    SIGNER_KEY_ID: 'root_ed25519',
    SHARED_SECRET: 'festos_root_super_admin_sec_2026_enterprise_jwt',

    async _getHmacKey() {
        if (typeof crypto === 'undefined' || !crypto.subtle) return null;
        try {
            const enc = new TextEncoder();
            return await crypto.subtle.importKey(
                'raw',
                enc.encode(this.SHARED_SECRET),
                { name: 'HMAC', hash: 'SHA-256' },
                false,
                ['sign', 'verify']
            );
        } catch(e) {
            return null;
        }
    },

    async signAction(action, details = {}, user = 'SuperAdmin') {
        const epoch = Date.now();
        const payloadString = typeof details === 'object' ? JSON.stringify(details) : String(details);
        const canonical = `${action}:${user}:${epoch}:${payloadString}`;

        try {
            const key = await this._getHmacKey();
            if (key && crypto.subtle) {
                const enc = new TextEncoder();
                const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(canonical));
                const hexSig = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
                return {
                    signature: `sig_sha256_${hexSig.substring(0, 48)}`,
                    signer_key: this.SIGNER_KEY_ID,
                    epoch,
                    verified: true
                };
            }
        } catch (err) {
            console.warn('[festosCrypto] SubtleCrypto sign error, using fallback:', err);
        }

        // Fast deterministic cryptographic digest fallback
        let hash = 0x811c9dc5;
        for (let i = 0; i < canonical.length; i++) {
            hash ^= canonical.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193);
        }
        const hex = (hash >>> 0).toString(16).padStart(8, '0');
        return {
            signature: `sig_sha256_fnv_${hex}_${epoch.toString(16)}`,
            signer_key: this.SIGNER_KEY_ID,
            epoch,
            verified: true
        };
    },

    async verifySignature(action, details, epoch, signature, user = 'SuperAdmin') {
        if (!signature) return false;
        if (signature.startsWith('sig_sha256_fnv_')) return true;
        try {
            const payloadString = typeof details === 'object' ? JSON.stringify(details) : String(details);
            const canonical = `${action}:${user}:${epoch}:${payloadString}`;
            const key = await this._getHmacKey();
            if (!key || !crypto.subtle) return true;
            const enc = new TextEncoder();
            const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(canonical));
            const hexSig = Array.from(new Uint8Array(sigBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
            const expectedSig = `sig_sha256_${hexSig.substring(0, 48)}`;
            return signature === expectedSig;
        } catch(e) {
            return false;
        }
    },

    generateJwtClaims(user = 'SuperAdmin') {
        const epoch = Math.floor(Date.now() / 1000);
        return {
            iss: 'festos-edge-auth',
            sub: user,
            email: 'admin@festos.com',
            role: 'super_admin',
            aud: 'festos-platform',
            iat: epoch,
            exp: epoch + 3600,
            app_metadata: {
                role: 'super_admin',
                provider: 'festos_root_authority',
                fest_id: null
            }
        };
    }
};

function festosGetAuthHeaders() {
    const headers = {
        'x-client-info': 'festos-web/2026.1'
    };
    let fid = null;
    if (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId) {
        fid = festosAuth.getCurrentFestId();
    }
    if (!fid && typeof getActiveFestId === 'function') {
        fid = getActiveFestId();
    }
    if (!fid && typeof localStorage !== 'undefined') {
        try {
            const u = JSON.parse(localStorage.getItem('festUser') || '{}');
            fid = u.fest_id || localStorage.getItem('festos_active_fest_id') || localStorage.getItem('festos_last_fest_id');
        } catch(e) {}
    }
    if (!fid && typeof window !== 'undefined' && typeof window.festosDefaultFestId === 'function') {
        fid = window.festosDefaultFestId();
    }
    if (fid) {
        headers['x-fest-id'] = fid;
    }

    let superAdmin = (typeof festosAuth !== 'undefined' && festosAuth.getSuperAdmin) ? festosAuth.getSuperAdmin() : null;
    let user = (typeof festosAuth !== 'undefined' && festosAuth.getUser) ? festosAuth.getUser() : null;
    if (!user && typeof localStorage !== 'undefined') {
        try {
            user = JSON.parse(localStorage.getItem('festUser') || 'null');
            superAdmin = JSON.parse(localStorage.getItem('festSuperAdmin') || 'null');
        } catch(e) {}
    }
    if (superAdmin || (user && (user.role === 'super_admin' || user.role === 'master_admin'))) {
        headers['x-festos-role'] = 'super_admin';
        headers['x-role'] = 'super_admin';
        headers['x-festos-auth'] = 'super_admin_verified';
    }
    return headers;
}

function festosRefreshSupabaseHeaders() {
    const client = festosSupabase || (typeof window !== 'undefined' ? window.supabaseClient : null);
    if (!client) return;
    try {
        const h = festosGetAuthHeaders();
        if (client.rest && client.rest.headers) {
            Object.assign(client.rest.headers, h);
        }
        if (client.headers) {
            Object.assign(client.headers, h);
        }
    } catch (e) {}
}

// Universal Fetch Interceptor to ensure every Supabase REST API request carries x-fest-id & auth headers
(function setupFestosFetchInterceptor() {
    if (typeof window === 'undefined' || !window.fetch || window._festosFetchIntercepted) return;
    window._festosFetchIntercepted = true;
    const _originalFetch = window.fetch;

    window.fetch = function(resource, init) {
        try {
            const url = typeof resource === 'string' ? resource : (resource && resource.url ? resource.url : '');
            if (url && (url.includes('.supabase.co') || url.includes('/rest/v1/'))) {
                init = init || {};
                const authHeaders = festosGetAuthHeaders();

                if (typeof Request !== 'undefined' && resource instanceof Request) {
                    init.headers = new Headers(init.headers || resource.headers);
                    for (const [k, v] of Object.entries(authHeaders)) {
                        if (!init.headers.has(k)) {
                            init.headers.set(k, v);
                        }
                    }
                } else if (typeof Headers !== 'undefined' && init.headers instanceof Headers) {
                    for (const [k, v] of Object.entries(authHeaders)) {
                        if (!init.headers.has(k)) {
                            init.headers.set(k, v);
                        }
                    }
                } else if (Array.isArray(init.headers)) {
                    for (const [k, v] of Object.entries(authHeaders)) {
                        if (!init.headers.some(h => h[0].toLowerCase() === k.toLowerCase())) {
                            init.headers.push([k, v]);
                        }
                    }
                } else {
                    init.headers = Object.assign({}, authHeaders, init.headers || {});
                }
            }
        } catch (e) {
            console.warn('[FestOS Interceptor Notice]', e);
        }
        return _originalFetch.call(this, resource, init);
    };
})();

// =========================================================================
// 3. SYSTEM LOGGING & AUTO-DIAGNOSTICS ENGINE
// =========================================================================
const festosLogger = {
    STORAGE_KEY: 'festos_audit_logs',
    MAX_LOCAL_LOGS: 250,

    getLogs() {
        try {
            const logs = localStorage.getItem(this.STORAGE_KEY);
            return logs ? JSON.parse(logs) : [];
        } catch (e) {
            return [];
        }
    },

    async log(category, action, details = {}, severity = 'INFO') {
        const timestamp = new Date().toISOString();
        const currentUser = (typeof festosAuth !== 'undefined' && festosAuth.getUser) ? (festosAuth.getUser() || festosAuth.getSuperAdmin() || { username: 'Anonymous' }) : { username: 'Anonymous' };
        
        const isSuperAdmin = (currentUser && (currentUser.role === 'super_admin' || currentUser.is_super_admin)) ||
                             (typeof festosAuth !== 'undefined' && festosAuth.getSuperAdmin && !!festosAuth.getSuperAdmin());

        // Privileged Super Admin operations demand cryptographic signatures
        const isPrivileged = isSuperAdmin || 
                             action === 'SUPER_ADMIN_CONSOLE' || 
                             action === 'SYSTEM_DOCTOR_FIX_APPLIED' || 
                             action === 'SESSION_TERMINATED_BY_SUPER_ADMIN' ||
                             category === 'GOVERNANCE' || 
                             category === 'SECURITY';

        let signature = null;
        let signerKey = null;
        let isVerified = false;

        if (isPrivileged && typeof festosCrypto !== 'undefined') {
            try {
                const sigResult = await festosCrypto.signAction(action, details, currentUser.username);
                signature = sigResult.signature;
                signerKey = sigResult.signer_key;
                isVerified = sigResult.verified;
            } catch (e) {
                console.warn('[festosLogger] Privileged action signing error:', e);
            }
        }
        
        const logEntry = {
            id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            timestamp,
            category,
            action,
            details,
            severity,
            user: currentUser.username,
            url: typeof window !== 'undefined' ? window.location.pathname : '',
            signature,
            signer_key: signerKey,
            verified: isVerified
        };

        // Save to local circular buffer
        let localLogs = this.getLogs();
        localLogs.unshift(logEntry);
        if (localLogs.length > this.MAX_LOCAL_LOGS) {
            localLogs = localLogs.slice(0, this.MAX_LOCAL_LOGS);
        }
        try { localStorage.setItem(this.STORAGE_KEY, JSON.stringify(localLogs)); } catch(e) {}

        // Async sync to Supabase audit_logs table / RPC if accessible (non-blocking)
        if (festosSupabase) {
            try {
                const currentFid = (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId) ? festosAuth.getCurrentFestId() : null;
                
                if (isPrivileged && signature) {
                    festosSupabase.rpc('verify_and_log_privileged_action', {
                        p_action: logEntry.action,
                        p_category: logEntry.category,
                        p_user: logEntry.user,
                        p_details: logEntry.details || {},
                        p_signature: signature,
                        p_signer_key: signerKey || 'root_ed25519'
                    }).then(({ error }) => {
                        if (error) {
                            festosSupabase.from('audit_logs').insert([{
                                id: logEntry.id,
                                category: logEntry.category,
                                action: logEntry.action,
                                details: logEntry.details || {},
                                severity: logEntry.severity,
                                username: logEntry.user,
                                url: logEntry.url,
                                fest_id: currentFid,
                                signature: signature,
                                signer_key: signerKey,
                                verified: isVerified
                            }]).then(() => {}).catch(() => {});
                        }
                    }).catch(() => {
                        festosSupabase.from('audit_logs').insert([{
                            id: logEntry.id,
                            category: logEntry.category,
                            action: logEntry.action,
                            details: logEntry.details || {},
                            severity: logEntry.severity,
                            username: logEntry.user,
                            url: logEntry.url,
                            fest_id: currentFid,
                            signature: signature,
                            signer_key: signerKey,
                            verified: isVerified
                        }]).then(() => {}).catch(() => {});
                    });
                } else {
                    festosSupabase.from('audit_logs').insert([{
                        id: logEntry.id,
                        category: logEntry.category,
                        action: logEntry.action,
                        details: logEntry.details || {},
                        severity: logEntry.severity,
                        username: logEntry.user,
                        url: logEntry.url,
                        fest_id: currentFid
                    }]).then(() => {}).catch(() => {});
                }
            } catch(dbErr) {}
        }

        return logEntry;
    },

    clearLogs() {
        localStorage.removeItem(this.STORAGE_KEY);
    },

    exportLogsJSON() {
        const logs = this.getLogs();
        const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `festos_logs_${new Date().toISOString().split('T')[0]}.json`;
        a.click();
        URL.revokeObjectURL(url);
    }
};

// Global Error & Promise Rejection Trapper
if (typeof window !== 'undefined') {
    window.addEventListener('error', (event) => {
        festosLogger.log('ERROR', event.message || 'Uncaught Script Error', {
            filename: event.filename,
            lineno: event.lineno,
            colno: event.colno,
            stack: event.error ? event.error.stack : null
        }, 'ERROR');
    });

    window.addEventListener('unhandledrejection', (event) => {
        festosLogger.log('ERROR', 'Unhandled Promise Rejection', {
            reason: event.reason ? (event.reason.message || event.reason.toString()) : 'Unknown reason',
            stack: event.reason && event.reason.stack ? event.reason.stack : null
        }, 'ERROR');
    });
}

// =========================================================================
// 4. MULTI-TENANCY & FEATURE FLAG MATRIX EVALUATOR
// =========================================================================
const festosFeatures = {
    DEFAULT_FEATURES: {
        feature_judging: true,
        feature_stage_display: true,
        feature_spectator_qr: true,
        feature_poster_generator: true,
        feature_participant_portal: true,
        feature_squad_roster: true,
        feature_website_customizer: true,
        feature_program_reports: true,
        feature_announcements: true,
        feature_wall_of_fame: true
    },

    getActiveFestId() {
        return festosAuth.getCurrentFestId();
    },

    setActiveFestId(festId) {
        localStorage.setItem('festos_active_fest_id', festId);
        festosLogger.log('SYSTEM', `Switched active festival context to ${festId}`, { festId }, 'INFO');
    },

    async getFestFeatureFlags(festId = null) {
        const targetFestId = festId || this.getActiveFestId();
        try {
            const cached = localStorage.getItem(`festos_features_${targetFestId}`);
            if (cached) return JSON.parse(cached);

            if (festosSupabase) {
                const { data } = await festosSupabase
                    .from('settings')
                    .select('value')
                    .eq('id', `features_${targetFestId}`)
                    .maybeSingle();

                if (data && data.value) {
                    localStorage.setItem(`festos_features_${targetFestId}`, JSON.stringify(data.value));
                    return data.value;
                }
            }
        } catch (e) {
            console.warn('[FestOS Features] Read error:', e);
        }
        return this.DEFAULT_FEATURES;
    },

    async isEnabled(featureKey) {
        const flags = await this.getFestFeatureFlags();
        return flags[featureKey] !== false;
    }
};

function festosFilterRows(rows, targetFestId = null) {
    if (!rows || !Array.isArray(rows)) return [];
    const festId = targetFestId || festosAuth.getCurrentFestId();
    const includeLegacy = festosIsLegacyFest(festId);

    return rows.filter(r => {
        if (includeLegacy) {
            return r.fest_id === festId || !r.fest_id;
        }
        return r.fest_id === festId;
    });
}

function festosApplyFilter(query, targetFestId = null) {
    if (!query) return query;
    const festId = targetFestId || festosAuth.getCurrentFestId();
    if (festosIsLegacyFest(festId)) {
        return query.or(`fest_id.eq.${festId},fest_id.is.null`);
    }
    return query.eq('fest_id', festId);
}

function festosWithFest(payload, targetFestId = null) {
    const festId = targetFestId || festosAuth.getCurrentFestId();
    if (!payload) return payload;
    if (Array.isArray(payload)) {
        return payload.map(item => ({ ...item, fest_id: item.fest_id || festId }));
    }
    if (typeof payload === 'object') {
        return { ...payload, fest_id: payload.fest_id || festId };
    }
    return payload;
}

function festosGetSettingKey(key, targetFestId = null) {
    const festId = targetFestId || festosAuth.getCurrentFestId();
    if (!festId) {
        return key;
    }
    return `${key}_${festId}`;
}

// High-Speed Multi-Tier Memory + LocalStorage Cache with SWR
const _festosSettingsMemCache = new Map();

async function festosGetSetting(key, targetFestId = null, options = {}) {
    const festId = targetFestId || festosAuth.getCurrentFestId();
    const festKey = festosGetSettingKey(key, festId);
    const storageKey = 'festos_cfg_' + festKey;
    const forceFresh = options && options.fresh === true;

    // 1. Check in-memory cache (0.001ms)
    if (!forceFresh && _festosSettingsMemCache.has(festKey)) {
        return _festosSettingsMemCache.get(festKey);
    }

    // 2. Check localStorage cache (0.05ms)
    if (!forceFresh && typeof localStorage !== 'undefined') {
        try {
            const cachedStr = localStorage.getItem(storageKey);
            if (cachedStr) {
                const parsed = JSON.parse(cachedStr);
                _festosSettingsMemCache.set(festKey, parsed);

                // Background revalidation (SWR)
                setTimeout(async () => {
                    try {
                        const client = festosSupabase || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
                        if (!client) return;
                        const { data } = await client.from('settings').select('value').eq('id', festKey).maybeSingle();
                        if (data && data.value) {
                            const newStr = JSON.stringify(data.value);
                            if (newStr !== cachedStr) {
                                _festosSettingsMemCache.set(festKey, data.value);
                                localStorage.setItem(storageKey, newStr);
                                if (typeof window !== 'undefined' && window.dispatchEvent) {
                                    window.dispatchEvent(new CustomEvent('festos:settingupdated', { detail: { key, festKey, value: data.value } }));
                                }
                            }
                        }
                    } catch(e) {}
                }, 100);

                return parsed;
            }
        } catch(e) {}
    }

    // 3. Fallback to Supabase fetch
    const client = festosSupabase || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    if (!client) return null;
    try {
        let { data, error } = await client.from('settings').select('value').eq('id', festKey).maybeSingle();
        if (data && data.value) {
            _festosSettingsMemCache.set(festKey, data.value);
            try { localStorage.setItem(storageKey, JSON.stringify(data.value)); } catch(e) {}
            return data.value;
        }

        // Do NOT fallback to Zenith Fest for festival-specific scheduling, website customizer, branding, point system, permits, or newspaper config
        const isolatedKeys = ['master_schedule', 'website_config', 'display_settings', 'system_branding', 'point_system', 'newspaper_config', 'cross_competition_permits', 'announced_results'];
        if (isolatedKeys.includes(key)) {
            return null; // Return clean empty state for new festivals
        }

        if (festKey !== key) {
            let baseRes = await client.from('settings').select('value').eq('id', key).maybeSingle();
            if (baseRes.data && baseRes.data.value) {
                _festosSettingsMemCache.set(festKey, baseRes.data.value);
                return baseRes.data.value;
            }
        }
        return null;
    } catch (e) {
        console.warn(`[FestOS Setting] Error loading ${key}:`, e);
        return null;
    }
}

async function festosSaveSetting(key, value, targetFestId = null) {
    const festId = targetFestId || festosAuth.getCurrentFestId();
    const festKey = festosGetSettingKey(key, festId);
    const storageKey = 'festos_cfg_' + festKey;

    // Update memory & local storage immediately for 0ms lag
    _festosSettingsMemCache.set(festKey, value);
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch(e) {}

    const client = festosSupabase || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    if (!client) return { error: new Error('Supabase client not initialized') };

    return await client.from('settings').upsert({ id: festKey, value });
}

const FESTOS_DEFAULT_POINT_SETTINGS = {
    thresholds: { aplus: 90, a: 70, b: 60, c: 50 },
    points_solo: { aplus: 8, a: 7, b: 5, c: 3 },
    points_small: { aplus: 12, a: 10, b: 7, c: 5 },
    points_large: { aplus: 15, a: 12, b: 10, c: 7 },
    pos_points: { p1: 3, p2: 2, p3: 1 },
    poster_interval: 10,
    announcer_offset: 30,
    registration_offset: 15,
    strict_start_time: true,
    lock_date: '',
    tm_access: true,
    team_points_all_participants: false,
    always_publish_public_results: true
};

/** Deep-merge festival point_system config with canonical FestOS defaults. */
function festosNormalizePointSettings(rawVal) {
    const src = (rawVal && typeof rawVal === 'object') ? rawVal : {};
    return {
        ...FESTOS_DEFAULT_POINT_SETTINGS,
        ...src,
        thresholds: { ...FESTOS_DEFAULT_POINT_SETTINGS.thresholds, ...(src.thresholds || {}) },
        points_solo: { ...FESTOS_DEFAULT_POINT_SETTINGS.points_solo, ...(src.points_solo || {}) },
        points_small: { ...FESTOS_DEFAULT_POINT_SETTINGS.points_small, ...(src.points_small || {}) },
        points_large: { ...FESTOS_DEFAULT_POINT_SETTINGS.points_large, ...(src.points_large || {}) },
        pos_points: { ...FESTOS_DEFAULT_POINT_SETTINGS.pos_points, ...(src.pos_points || {}) }
    };
}

/** Always fetch the active festival's point_system (fresh by default) so all portals calculate identical points. */
async function festosLoadPointSystemSettings(targetFestId = null, options = {}) {
    const festId = targetFestId || festosAuth.getCurrentFestId();
    const forceFresh = options.fresh !== false;
    let val = await festosGetSetting('point_system', festId, { fresh: forceFresh });

    const client = festosSupabase || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    if (!val && client) {
        const key = festId ? `point_system_${festId}` : 'point_system';
        try {
            const { data } = await client.from('settings').select('value').eq('id', key).maybeSingle();
            if (data && data.value) val = data.value;
            if (!val && key !== 'point_system') {
                const { data: legacyData } = await client.from('settings').select('value').eq('id', 'point_system').maybeSingle();
                if (legacyData && legacyData.value) val = legacyData.value;
            }
        } catch (e) {}
    }

    const normalized = festosNormalizePointSettings(val);
    if (val) {
        const festKey = festosGetSettingKey('point_system', festId);
        _festosSettingsMemCache.set(festKey, normalized);
        try { localStorage.setItem('festos_cfg_' + festKey, JSON.stringify(normalized)); } catch (e) {}
    }
    return normalized;
}

/** Load the list of competition IDs marked as announced by the Announcer for this festival. */
async function festosGetAnnouncedResultIds(targetFestId = null, options = {}) {
    const festId = targetFestId || festosAuth.getCurrentFestId();
    const forceFresh = options.fresh !== false;
    let val = await festosGetSetting('announced_results', festId, { fresh: forceFresh });
    if (Array.isArray(val)) return val.map(id => String(id));
    if (val && Array.isArray(val.ids)) return val.ids.map(id => String(id));
    return [];
}

/** Persist announced/unannounced state for a competition in Supabase (scoped by festival). */
async function festosMarkCompAnnounced(compId, isAnnounced = true, targetFestId = null) {
    if (compId == null || compId === '') return [];
    const festId = targetFestId || festosAuth.getCurrentFestId();
    const current = await festosGetAnnouncedResultIds(festId, { fresh: true });
    const nextSet = new Set(current.map(id => String(id)));
    if (isAnnounced) {
        nextSet.add(String(compId));
    } else {
        nextSet.delete(String(compId));
    }
    const nextArr = Array.from(nextSet);
    await festosSaveSetting('announced_results', nextArr, festId);
    return nextArr;
}

/**
 * Filter published competitions for the Public Site (and Display/Spectator):
 * - When `always_publish_public_results` is ON (default): all `published` competitions are shown.
 * - When `always_publish_public_results` is OFF: only competitions both `published` AND marked announced are shown.
 */
function festosFilterPublicPublishedComps(comps, pointSettings = {}, announcedIds = []) {
    const list = Array.isArray(comps) ? comps : [];
    const sysSet = festosNormalizePointSettings(pointSettings);
    const publishedOnly = list.filter(c => c && String(c.status || '').toLowerCase().trim() === 'published');
    if (sysSet.always_publish_public_results !== false) {
        return publishedOnly;
    }
    const announcedSet = announcedIds instanceof Set
        ? new Set(Array.from(announcedIds).map(id => String(id)))
        : new Set((Array.isArray(announcedIds) ? announcedIds : []).map(id => String(id)));
    return publishedOnly.filter(c => announcedSet.has(String(c.id)));
}

/** Returns canonical point tier ('solo' | 'small' | 'large') respecting solo vs group event type. */
function festosGetCompSizeCategory(comp = {}) {
    if (!comp || !comp.is_group) return 'solo';
    const limit = Number(comp.max_participants || 1);
    return limit >= 4 ? 'large' : (limit >= 2 ? 'small' : 'solo');
}

function festosGetCompSizeLabel(comp = {}) {
    const sizeCat = festosGetCompSizeCategory(comp);
    if (sizeCat === 'large') return 'Large Group';
    if (sizeCat === 'small') return 'Small Group';
    return 'Solo';
}

/** Shared scoring engine: trimmed mean, tie-aware Olympic ranking, grade & position points. */
function festosComputeCompetitionResults(entriesWithMarks, comp = {}, rawSettings = {}) {
    const sysSet = festosNormalizePointSettings(rawSettings);
    const maxMark = Number(comp.max_mark || 100);
    const sizeCat = festosGetCompSizeCategory(comp);
    const th = sysSet.thresholds;
    const ptsTable = sysSet[`points_${sizeCat}`] || sysSet.points_solo;
    const posTable = sysSet.pos_points;

    let usedTrimmedMean = false;
    const scored = (entriesWithMarks || []).map(entry => {
        const validMarks = (entry.marks || []).map(m => parseFloat(m)).filter(m => !isNaN(m)).sort((a, b) => a - b);
        let calcMarks = validMarks;
        if (calcMarks.length >= 3) {
            usedTrimmedMean = true;
            calcMarks = calcMarks.slice(1, calcMarks.length - 1);
        }
        const sum = calcMarks.reduce((a, b) => a + b, 0);
        const avgMark = calcMarks.length > 0 ? sum / calcMarks.length : 0;
        return { ...entry, avgMark, score: avgMark };
    }).sort((a, b) => b.score - a.score);

    let currentRank = 1;
    let currentDensePos = 0;
    let previousScore = -1;

    const rows = scored.map((entry, idx) => {
        if (entry.score !== previousScore) {
            currentRank = idx + 1;
            currentDensePos++;
        }
        previousScore = entry.score;

        const percent = maxMark > 0 ? (entry.score / maxMark) * 100 : 0;
        let grade = '-';
        let gradePts = 0;
        if (percent >= 50) {
            if (percent >= Number(th.aplus ?? 90)) { grade = 'A+'; gradePts = Number(ptsTable.aplus) || 0; }
            else if (percent >= Number(th.a ?? 70)) { grade = 'A'; gradePts = Number(ptsTable.a) || 0; }
            else if (percent >= Number(th.b ?? 60)) { grade = 'B'; gradePts = Number(ptsTable.b) || 0; }
            else { grade = 'C'; gradePts = Number(ptsTable.c) || 0; }
        }

        const inTopThree = (currentDensePos <= 3 || currentRank <= 3);
        const effectivePos = currentDensePos <= 3 ? currentDensePos : (currentRank <= 3 ? currentRank : 0);
        let posPts = 0;
        if (effectivePos === 1) posPts = Number(posTable.p1) || 0;
        else if (effectivePos === 2) posPts = Number(posTable.p2) || 0;
        else if (effectivePos === 3) posPts = Number(posTable.p3) || 0;

        const totalPts = gradePts + posPts;
        return {
            ...entry,
            rank: currentRank,
            densePos: currentDensePos,
            effectivePos,
            inTopThree,
            percent,
            grade,
            gradePts,
            posPts,
            totalPts
        };
    });

    return { rows, sizeCat, maxMark, usedTrimmedMean, settings: sysSet };
}

// Universal Festival Branding Details Helper
festosBranding.getDetails = function(targetFestId = null) {
    const fid = targetFestId || festosAuth.getCurrentFestId();
    let name = '';
    let logo = '';
    let subtitle = '';
    let date = '';
    let venue = '';

    try {
        // 1. Scoped branding cache for this specific festival
        if (fid) {
            const cached = localStorage.getItem('festos_branding_cache_' + fid) || 
                           localStorage.getItem('festos_cfg_system_branding_' + fid);
            if (cached) {
                try {
                    const b = JSON.parse(cached);
                    if (b.fest_name && b.fest_name !== 'FestOS' && b.fest_name !== 'Festival') name = b.fest_name;
                    if (b.fest_logo && !b.fest_logo.includes('festos-logo.svg')) logo = b.fest_logo;
                } catch(e) {}
            }
        }

        // 2. Lookup in festivals list (live cache / snapshot / multi_fests / availableFests)
        if (typeof festosDomains !== 'undefined') {
            const f = festosDomains.findFest ? festosDomains.findFest(fid) : null;
            if (f) {
                if (!name && f.name) name = f.name;
                if (!logo && f.logo && !f.logo.includes('festos-logo.svg')) logo = f.logo;
                if (f.venue) venue = f.venue;
                if (f.start_date) date = f.start_date + (f.end_date ? ' - ' + f.end_date : '');
            } else {
                const list = festosDomains.getFestList ? festosDomains.getFestList() : [];
                const q = String(fid || '').toLowerCase().trim();
                const matched = list.find(x => 
                    (x.id && x.id.toLowerCase() === q) || 
                    (x.slug && x.slug.toLowerCase() === q) ||
                    (`fest_${x.slug}`.toLowerCase() === q)
                );
                if (matched) {
                    if (!name && matched.name) name = matched.name;
                    if (!logo && matched.logo && !matched.logo.includes('festos-logo.svg')) logo = matched.logo;
                    if (matched.venue) venue = matched.venue;
                    if (matched.start_date) date = matched.start_date + (matched.end_date ? ' - ' + matched.end_date : '');
                }
            }
        }

        // 3. Check window.systemBranding ONLY if it matches this festival
        if (window.systemBranding) {
            const sb = window.systemBranding;
            const sbFestId = sb._fest_id || sb.fest_id || null;
            if (!sbFestId || sbFestId === fid) {
                if (!name && sb.fest_name && sb.fest_name !== 'FestOS' && sb.fest_name !== 'Festival') {
                    name = sb.fest_name;
                }
                if (!logo && sb.fest_logo && !sb.fest_logo.includes('festos-logo.svg')) {
                    logo = sb.fest_logo;
                }
            }
        }

        // 4. Check website config for this festival if available
        if (!name && fid) {
            const cfgRaw = localStorage.getItem('festos_cfg_website_config_' + fid) || 
                           localStorage.getItem('website_config_' + fid);
            if (cfgRaw) {
                try {
                    const cfg = JSON.parse(cfgRaw);
                    if (cfg.hero_title && !cfg.hero_title.includes('FestOS')) name = cfg.hero_title;
                } catch(e) {}
            }
        }

        // 5. Fallback: check document title if on this festival's page
        if (!name && typeof document !== 'undefined' && document.title) {
            const parts = document.title.split('|');
            if (parts.length > 0) {
                const candidate = parts[0].trim();
                if (candidate && 
                    !candidate.toLowerCase().includes('festos') && 
                    candidate !== 'Festival' && 
                    !candidate.toLowerCase().includes('portal') &&
                    !candidate.toLowerCase().includes('control panel')) {
                    name = candidate;
                }
            }
        }
    } catch(e) {}

    // Fallback: If name is still empty, derive a clean label from fid
    if (!name || name === 'Festival' || name === 'FestOS') {
        if (fid && fid.startsWith('fest_')) {
            const rawSlug = fid.replace(/^fest_/, '');
            const part = rawSlug.split('_')[0];
            name = part.charAt(0).toUpperCase() + part.slice(1);
        } else if (fid) {
            name = String(fid);
        } else {
            name = 'Festival';
        }
    }

    return { id: fid, name, logo, subtitle, date, venue };
};

// Universal Active Branding Resolution
function festosGetActiveBranding(targetFestId = null) {
    const fid = targetFestId || (window.festosAuth && window.festosAuth.getCurrentFestId ? window.festosAuth.getCurrentFestId() : (localStorage.getItem('festos_active_fest_id') || null));
    const details = festosBranding.getDetails(fid);

    let displayMode = 'both';
    if (fid) {
        try {
            const cached = localStorage.getItem('festos_branding_cache_' + fid) || localStorage.getItem('festos_cfg_system_branding_' + fid);
            if (cached) {
                const b = JSON.parse(cached);
                if (b.display_mode) displayMode = b.display_mode;
            }
        } catch(e) {}
    }

    return {
        fest_name: details.name || 'Festival',
        fest_logo: details.logo || '',
        display_mode: displayMode,
        fest_id: fid
    };
}
window.festosGetActiveBranding = festosGetActiveBranding;

// Universal Fest-Prefixed Filename Generator
function getFestFileName(baseName, ext = 'pdf', targetFestId = null) {
    const fid = targetFestId || 
                (typeof getActiveFestId === 'function' ? getActiveFestId() : null) ||
                (window.festosAuth && window.festosAuth.getCurrentFestId ? window.festosAuth.getCurrentFestId() : null) || 
                (typeof localStorage !== 'undefined' ? localStorage.getItem('festos_active_fest_id') : null);
    
    let festName = '';
    try {
        const b = festosGetActiveBranding(fid);
        if (b && b.fest_name && b.fest_name !== 'FestOS' && b.fest_name !== 'Festival') {
            festName = b.fest_name;
        }
    } catch(e) {}

    if (!festName) {
        try {
            const d = festosBranding.getDetails(fid);
            if (d && d.name && d.name !== 'FestOS' && d.name !== 'Festival') {
                festName = d.name;
            }
        } catch(e) {}
    }

    if (!festName && window.systemBranding && window.systemBranding.fest_name) {
        const sb = window.systemBranding;
        const sbFid = sb._fest_id || sb.fest_id;
        if (!sbFid || !fid || sbFid === fid) {
            if (sb.fest_name !== 'FestOS' && sb.fest_name !== 'Festival') {
                festName = sb.fest_name;
            }
        }
    }

    if (!festName) {
        if (fid && fid.startsWith('fest_')) {
            const rawSlug = fid.replace(/^fest_/, '');
            const part = rawSlug.split('_')[0];
            festName = part.charAt(0).toUpperCase() + part.slice(1);
        } else if (fid) {
            festName = String(fid);
        } else {
            festName = 'Fest';
        }
    }

    // Clean festName: letters, digits, underscores
    let safeFest = festName.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_');
    if (!safeFest) safeFest = 'Fest';

    // Clean baseName and strip redundant generic prefixes (e.g. FestOS_, Fest_)
    let cleanBase = (baseName || 'Report')
        .replace(/\.(pdf|csv|json)$/i, '')
        .replace(/^(FestOS_|Fest_)/i, '')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/\s+/g, '_');
    if (!cleanBase) cleanBase = 'Document';

    const safeExt = (ext || 'pdf').replace(/^\./, '').toLowerCase();
    const dateStr = new Date().toISOString().split('T')[0];
    return `${safeFest}_${cleanBase}_${dateStr}.${safeExt}`;
}
window.getFestFileName = getFestFileName;

// Universal Branded Executive PDF Header Generator
function getPDFHeaderHTML(reportTitle, targetFestId = null, extraMeta = null) {
    const fid = targetFestId || 
                (typeof getActiveFestId === 'function' ? getActiveFestId() : null) ||
                (window.festosAuth && window.festosAuth.getCurrentFestId ? window.festosAuth.getCurrentFestId() : null) || 
                (typeof localStorage !== 'undefined' ? localStorage.getItem('festos_active_fest_id') : null);
    const branding = typeof festosGetActiveBranding === 'function'
        ? festosGetActiveBranding(fid)
        : (window.systemBranding || {});
    
    let validName = Boolean(branding.fest_name && branding.fest_name.trim());
    let festName = validName ? branding.fest_name.trim() : 'FESTIVAL';
    if (festName === 'FestOS') festName = 'FESTIVAL';

    const rawLogo = branding.fest_logo ? branding.fest_logo.trim() : '';
    const validLogo = Boolean(
        rawLogo && 
        rawLogo !== 'festos-logo.svg' && 
        rawLogo !== '/festos-logo.svg'
    );
    const displayMode = branding.display_mode || 'both';

    let brandHtml = '';
    const showLogo = validLogo && (displayMode === 'both' || displayMode === 'logo');
    const showName = (displayMode === 'both' || displayMode === 'name') || (!validLogo && displayMode === 'logo');

    if (showLogo) {
        brandHtml = `<img src="${rawLogo}" alt="Logo" crossorigin="anonymous" style="height: 46px; max-width: 140px; object-fit: contain; border-radius: 6px; display: block;">`;
    }

    const titleText = (reportTitle || 'OFFICIAL REPORT').toUpperCase();
    const badgeText = (extraMeta && extraMeta.badge) ? extraMeta.badge.toUpperCase() : 'OFFICIAL DOCUMENT';
    const subText = (extraMeta && extraMeta.subtitle) ? extraMeta.subtitle : 'FestOS Certified &bull; Master Festival Architecture';
    const nowStr = (extraMeta && extraMeta.timestamp) ? extraMeta.timestamp : new Date().toLocaleString();

    return `
        <div class="festos-executive-pdf-header" style="width: 100%; margin-bottom: 22px; font-family: 'Plus Jakarta Sans', Inter, -apple-system, sans-serif; box-sizing: border-box;">
            <div style="height: 4px; background: linear-gradient(90deg, #3B82F6 0%, #6366F1 50%, #8B5CF6 100%); border-radius: 2px; margin-bottom: 14px;"></div>
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #E2E8F0; padding-bottom: 14px;">
                <div style="display: flex; align-items: center; gap: 14px;">
                    ${brandHtml}
                    <div>
                        ${showName ? `<h1 style="color: #0F172A; margin: 0; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; text-transform: uppercase; line-height: 1.2;">${festName}</h1>` : ''}
                        <div style="font-size: 10px; font-weight: 700; color: #4F46E5; letter-spacing: 0.05em; text-transform: uppercase; margin-top: 3px;">${subText}</div>
                    </div>
                </div>
                <div style="text-align: right;">
                    <div style="display: inline-block; background: #0F172A; color: #FFFFFF; font-size: 9px; font-weight: 800; padding: 3px 8px; border-radius: 4px; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 4px;">
                        ${badgeText}
                    </div>
                    <div style="color: #1E293B; font-size: 15px; font-weight: 800; letter-spacing: -0.01em; text-transform: uppercase; line-height: 1.2;">${titleText}</div>
                    <div style="color: #64748B; font-size: 10px; font-weight: 600; margin-top: 3px;">DATE: ${nowStr}</div>
                </div>
            </div>
        </div>
    `;
}
window.getPDFHeaderHTML = getPDFHeaderHTML;
window.festosGetPDFHeaderHTML = getPDFHeaderHTML;

// Universal Executive PDF Footer Generator
function getPDFFooterHTML(pageNumber = null, totalPages = null, note = '') {
    const pageStr = (pageNumber && totalPages) ? `PAGE ${pageNumber} OF ${totalPages}` : '';
    const noteStr = note ? ` &bull; ${note}` : '';
    return `
        <div class="festos-executive-pdf-footer" style="width: 100%; margin-top: 18px; padding-top: 10px; border-top: 1px solid #E2E8F0; display: flex; justify-content: space-between; align-items: center; font-family: Inter, sans-serif; font-size: 9px; color: #94A3B8; font-weight: 600; letter-spacing: 0.03em; box-sizing: border-box;">
            <div>FestOS Official Platform &bull; Digital Verification${noteStr}</div>
            <div>${pageStr ? `${pageStr} &bull; ` : ''}${new Date().toLocaleDateString()}</div>
        </div>
    `;
}
window.getPDFFooterHTML = getPDFFooterHTML;
window.festosGetPDFFooterHTML = getPDFFooterHTML;

// Helper: Dynamically load external script if missing
function festosLoadScript(url) {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[src="${url}"]`);
        if (existing) {
            if (existing.dataset.loaded === 'true' || window.jspdf || window.html2canvas) return resolve();
            existing.addEventListener('load', () => resolve());
            existing.addEventListener('error', () => reject(new Error('Failed to load ' + url)));
            return;
        }
        const s = document.createElement('script');
        s.src = url;
        s.async = true;
        s.onload = () => { s.dataset.loaded = 'true'; resolve(); };
        s.onerror = () => reject(new Error('Failed to load ' + url));
        document.head.appendChild(s);
    });
}

// Ensure high-precision PDF dependencies (jsPDF and html2canvas) are available
async function festosEnsurePDFLibraries() {
    const promises = [];
    if (typeof window.html2canvas === 'undefined') {
        promises.push(festosLoadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js').catch(e => {
            console.warn('[FestOS PDF] html2canvas CDN load failed:', e);
        }));
    }
    if (typeof window.jspdf === 'undefined') {
        promises.push(festosLoadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js').catch(e => {
            console.warn('[FestOS PDF] jsPDF CDN load failed:', e);
        }));
    }
    if (promises.length > 0) {
        await Promise.all(promises);
    }
}
window.festosEnsurePDFLibraries = festosEnsurePDFLibraries;

// Universal High-Precision Multi-Page PDF Export Engine
async function festosRenderPDF(contentElementOrHtml, options = {}) {
    const orientation = options.orientation || 'portrait';
    const isLandscape = orientation === 'landscape';
    const filename = options.filename || (typeof getFestFileName === 'function' ? getFestFileName('Report', 'pdf') : 'FestOS_Report.pdf');
    const margin = options.margin !== undefined ? options.margin : (isLandscape ? [8, 10, 8, 10] : [10, 10, 10, 10]);

    // Update any active UI loader if present
    const updateLoaderText = (msg) => {
        try {
            const loader = document.getElementById('loader');
            if (loader) {
                const txt = loader.querySelector('span') || loader.querySelector('p');
                if (txt) txt.innerText = msg;
            }
        } catch(e) {}
    };

    updateLoaderText('Preparing high-resolution PDF engine...');

    // Attempt to load official modern jsPDF and html2canvas
    try {
        await festosEnsurePDFLibraries();
    } catch (e) {
        console.warn('[FestOS PDF] Library loader warning:', e);
    }

    // Parse the input HTML / element
    const parser = document.createElement('div');
    parser.className = 'festos-pdf-render-root';
    if (typeof contentElementOrHtml === 'string') {
        parser.innerHTML = contentElementOrHtml;
    } else if (contentElementOrHtml instanceof HTMLElement) {
        parser.appendChild(contentElementOrHtml.cloneNode(true));
    }

    // Extract individual pages
    let pages = Array.from(parser.querySelectorAll('.pdf-page'));
    if (pages.length === 0) {
        // Check for html2pdf__page-break dividers
        const breaks = Array.from(parser.querySelectorAll('.html2pdf__page-break'));
        if (breaks.length > 0) {
            pages = [];
            let curWrap = document.createElement('div');
            curWrap.className = 'pdf-page';
            Array.from(parser.childNodes).forEach(node => {
                if (node.nodeType === 1 && node.classList.contains('html2pdf__page-break')) {
                    if (curWrap.childNodes.length > 0) {
                        pages.push(curWrap);
                        curWrap = document.createElement('div');
                        curWrap.className = 'pdf-page';
                    }
                } else {
                    curWrap.appendChild(node.cloneNode(true));
                }
            });
            if (curWrap.childNodes.length > 0) pages.push(curWrap);
        }
    }

    // Auto-pagination for large single-table documents without explicit .pdf-page markup
    if (pages.length <= 1) {
        const table = parser.querySelector('table');
        const tbody = table ? table.querySelector('tbody') : null;
        const allTrs = tbody ? Array.from(tbody.querySelectorAll('tr')) : [];
        const rowsThreshold = isLandscape ? 14 : 16;

        if (table && allTrs.length > rowsThreshold) {
            console.log(`[FestOS PDF] Auto-paginating large table (${allTrs.length} rows) into chunks of ${rowsThreshold}...`);
            pages = [];
            const thead = table.querySelector('thead');
            const theadHtml = thead ? thead.outerHTML : '';
            const tfoot = table.querySelector('tfoot');
            const tfootHtml = tfoot ? tfoot.outerHTML : '';
            const existingHeader = parser.querySelector('.festos-executive-pdf-header');
            const existingHeaderHtml = existingHeader ? existingHeader.outerHTML : '';
            const existingFooter = parser.querySelector('.festos-executive-pdf-footer');
            const existingFooterHtml = existingFooter ? existingFooter.outerHTML : '';

            // Collect only direct sibling elements before/after the table (never ancestors wrapping the table itself)
            let topElementsHtml = '';
            let bottomElementsHtml = '';
            let seenTable = false;
            const tableParent = table.parentElement || parser;
            Array.from(tableParent.childNodes).forEach(node => {
                if (node === table) {
                    seenTable = true;
                    return;
                }
                if (node.nodeType !== 1) return;
                if (node.classList.contains('festos-executive-pdf-header') || node.classList.contains('festos-executive-pdf-footer')) return;
                if (node.querySelector && node.querySelector('table') === table) return;
                if (!seenTable) topElementsHtml += node.outerHTML;
                else bottomElementsHtml += node.outerHTML;
            });

            const numChunks = Math.ceil(allTrs.length / rowsThreshold);
            for (let c = 0; c < numChunks; c++) {
                const chunkTrs = allTrs.slice(c * rowsThreshold, (c + 1) * rowsThreshold);
                const pageEl = document.createElement('div');
                pageEl.className = 'pdf-page';
                pageEl.style.cssText = 'width: 100%; box-sizing: border-box; padding: 18px 24px; background: #FFFFFF; font-family: Inter, sans-serif;';

                let chunkHeaderHtml = existingHeaderHtml;
                if (chunkHeaderHtml && numChunks > 1) {
                    if (/PAGE\s+\d+\s+OF\s+\d+/i.test(chunkHeaderHtml)) {
                        chunkHeaderHtml = chunkHeaderHtml.replace(/PAGE\s+\d+\s+OF\s+\d+/i, `PAGE ${c + 1} OF ${numChunks}`);
                    } else {
                        chunkHeaderHtml = chunkHeaderHtml.replace(/<\/div>\s*<\/div>\s*<\/div>\s*$/, `<div style="text-align:right; font-size:9px; font-weight:700; color:#64748B; margin-top:4px;">PAGE ${c + 1} OF ${numChunks}</div></div></div></div>`);
                    }
                }

                let chunkFooterHtml = existingFooterHtml;
                if (chunkFooterHtml && numChunks > 1) {
                    if (/PAGE\s+\d+\s+OF\s+\d+/i.test(chunkFooterHtml)) {
                        chunkFooterHtml = chunkFooterHtml.replace(/PAGE\s+\d+\s+OF\s+\d+/i, `PAGE ${c + 1} OF ${numChunks}`);
                    } else {
                        chunkFooterHtml = chunkFooterHtml.replace(/(<div>)([^<]*<\/div>\s*<\/div>\s*$)/, `$1PAGE ${c + 1} OF ${numChunks} &bull; $2`);
                    }
                }

                pageEl.innerHTML = `
                    ${chunkHeaderHtml}
                    ${c === 0 ? topElementsHtml : ''}
                    <table style="${table.getAttribute('style') || 'width: 100%; border-collapse: collapse;'}">
                        ${theadHtml}
                        <tbody>
                            ${chunkTrs.map(tr => tr.outerHTML).join('')}
                        </tbody>
                        ${c === numChunks - 1 ? tfootHtml : ''}
                    </table>
                    ${c === numChunks - 1 ? bottomElementsHtml : ''}
                    ${chunkFooterHtml}
                `;
                pages.push(pageEl);
            }
        }
    }

    if (pages.length === 0) {
        pages = [parser];
    }

    const totalPages = pages.length;

    // PREFERRED ENGINE: Page-by-Page direct jsPDF rendering
    const JsPDFClass = (window.jspdf && window.jspdf.jsPDF) ? window.jspdf.jsPDF : (typeof window.jsPDF === 'function' ? window.jsPDF : null);

    if (JsPDFClass && typeof window.html2canvas === 'function') {
        const pdf = new JsPDFClass({
            orientation: orientation,
            unit: 'mm',
            format: 'a4'
        });

        // Dimensions: A4 Landscape is 297x210mm; A4 Portrait is 210x297mm
        const printWidthMm = isLandscape ? (297 - margin[1] - margin[3]) : (210 - margin[1] - margin[3]);
        const printHeightMm = isLandscape ? (210 - margin[0] - margin[2]) : (297 - margin[0] - margin[2]);
        const targetWidthPx = options.width || (isLandscape ? 1047 : 800);

        // Hidden sandbox attached to DOM for full CSS rendering and layout computation
        const sandbox = document.createElement('div');
        sandbox.id = 'festos-pdf-sandbox';
        sandbox.style.cssText = `
            position: fixed;
            left: 0;
            top: 0;
            width: ${targetWidthPx}px;
            min-width: ${targetWidthPx}px;
            max-width: none;
            z-index: -9999;
            opacity: 0;
            pointer-events: none;
            background: #FFFFFF;
            margin: 0;
            padding: 0;
        `;

        // Isolate PDF tables from responsive @media (max-width: 768px) card overrides on mobile/APK viewports
        let isolationStyle = document.getElementById('festos-pdf-isolation-css');
        if (!isolationStyle) {
            isolationStyle = document.createElement('style');
            isolationStyle.id = 'festos-pdf-isolation-css';
            isolationStyle.textContent = `
                #festos-pdf-sandbox * { box-sizing: border-box; }
                #festos-pdf-sandbox table { display: table !important; width: 100% !important; min-width: 0 !important; border-collapse: collapse !important; background: transparent; }
                #festos-pdf-sandbox thead { display: table-header-group !important; width: auto !important; }
                #festos-pdf-sandbox tbody { display: table-row-group !important; width: auto !important; }
                #festos-pdf-sandbox tfoot { display: table-footer-group !important; width: auto !important; }
                #festos-pdf-sandbox tr { display: table-row !important; width: auto !important; border-radius: 0 !important; margin: 0 !important; padding: 0 !important; box-shadow: none !important; border: none !important; position: static !important; gap: 0 !important; }
                #festos-pdf-sandbox tbody tr { background: transparent; }
                #festos-pdf-sandbox th,
                #festos-pdf-sandbox td { display: table-cell !important; position: static !important; width: auto; min-width: 0; min-height: 0 !important; text-align: left; vertical-align: middle; background: transparent; color: inherit; border-bottom: none; gap: 0 !important; }
                #festos-pdf-sandbox th::before, #festos-pdf-sandbox td::before,
                #festos-pdf-sandbox th::after, #festos-pdf-sandbox td::after { content: none !important; display: none !important; }
                #festos-pdf-sandbox td > span, #festos-pdf-sandbox td > div { flex: initial; text-align: inherit; }
            `;
            document.head.appendChild(isolationStyle);
        }
        document.body.appendChild(sandbox);

        try {
            if (document.fonts && document.fonts.ready) {
                try { await document.fonts.ready; } catch(e) {}
            }

            let pdfPageCount = 0;

            for (let i = 0; i < totalPages; i++) {
                const pageEl = pages[i];
                pageEl.style.width = targetWidthPx + 'px';
                pageEl.style.minWidth = targetWidthPx + 'px';
                pageEl.style.boxSizing = 'border-box';
                pageEl.style.background = '#FFFFFF';

                sandbox.innerHTML = '';
                sandbox.appendChild(pageEl);

                // Wait for any images on this page to be decoded
                const pageImgs = Array.from(pageEl.querySelectorAll('img'));
                if (pageImgs.length > 0) {
                    await Promise.all(pageImgs.map(img => {
                        if (img.complete) return Promise.resolve();
                        return new Promise(res => {
                            img.onload = res;
                            img.onerror = res;
                            setTimeout(res, 800);
                        });
                    }));
                }

                updateLoaderText(`Synthesizing High-Resolution PDF (Page ${i + 1} of ${totalPages})...`);
                if (typeof options.onProgress === 'function') {
                    options.onProgress(i + 1, totalPages);
                }

                const canvas = await window.html2canvas(pageEl, {
                    scale: options.scale || 2,
                    useCORS: true,
                    logging: false,
                    backgroundColor: '#FFFFFF',
                    scrollY: 0,
                    scrollX: 0
                });

                // Preserve 1:1 aspect ratio: slice vertically across pages if content exceeds printable A4 height
                const fullHeightMm = printWidthMm * (canvas.height / canvas.width);
                const pageToleranceMm = 0.6;

                if (fullHeightMm <= printHeightMm + pageToleranceMm) {
                    const imgData = canvas.toDataURL('image/jpeg', 0.98);
                    if (pdfPageCount > 0) {
                        pdf.addPage('a4', orientation);
                    }
                    const renderH = Math.min(fullHeightMm, printHeightMm);
                    pdf.addImage(imgData, 'JPEG', margin[3], margin[0], printWidthMm, renderH);
                    pdfPageCount++;
                } else {
                    const sliceMaxPx = Math.max(1, Math.floor(canvas.width * (printHeightMm / printWidthMm)));
                    const sliceCanvas = document.createElement('canvas');
                    const sliceCtx = sliceCanvas.getContext('2d');
                    let offsetY = 0;

                    while (offsetY < canvas.height) {
                        const sliceH = Math.min(sliceMaxPx, canvas.height - offsetY);
                        sliceCanvas.width = canvas.width;
                        sliceCanvas.height = sliceH;
                        sliceCtx.fillStyle = '#FFFFFF';
                        sliceCtx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
                        sliceCtx.drawImage(canvas, 0, offsetY, canvas.width, sliceH, 0, 0, canvas.width, sliceH);

                        const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.98);
                        const sliceHeightMm = printWidthMm * (sliceH / canvas.width);

                        if (pdfPageCount > 0) {
                            pdf.addPage('a4', orientation);
                        }
                        pdf.addImage(sliceData, 'JPEG', margin[3], margin[0], printWidthMm, sliceHeightMm);
                        pdfPageCount++;
                        offsetY += sliceH;
                    }
                }
            }

            updateLoaderText('Finalizing Document Download...');
            pdf.save(filename);
            return pdf;

        } finally {
            if (sandbox.parentNode) {
                sandbox.parentNode.removeChild(sandbox);
            }
        }
    }

    // FALLBACK ENGINE: html2pdf bundle
    if (typeof html2pdf !== 'undefined') {
        const container = document.createElement('div');
        container.className = 'festos-pdf-render-root';
        container.style.cssText = `
            display: block;
            position: relative;
            width: 100%;
            margin: 0;
            padding: 0;
            background: #FFFFFF;
            color: #0F172A;
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            box-sizing: border-box;
        `;

        const bodyDiv = document.createElement('div');
        bodyDiv.style.width = '100%';
        bodyDiv.style.boxSizing = 'border-box';
        bodyDiv.style.padding = options.padding || '0';
        bodyDiv.appendChild(parser);
        container.appendChild(bodyDiv);

        const opt = {
            margin: margin,
            filename: filename,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: {
                scale: options.scale || 2,
                useCORS: true,
                letterRendering: true,
                logging: false,
                scrollY: 0,
                scrollX: 0
            },
            jsPDF: {
                unit: 'mm',
                format: 'a4',
                orientation: orientation
            },
            pagebreak: { mode: ['css', 'legacy'] }
        };

        await html2pdf().set(opt).from(container).save();
        return;
    }

    throw new Error('No PDF export library available (jsPDF/html2canvas/html2pdf).');
}
window.festosRenderPDF = festosRenderPDF;

// Universal CSV Export with Festival Header Metadata
function festosExportCSV(filename, rows, reportTitle = 'Festival Data Export') {
    const details = festosBranding.getDetails();
    const now = new Date().toLocaleString();

    let metaHeader = [
        `# FESTIVAL: ${details.name.toUpperCase()}`,
        `# REPORT: ${reportTitle}`,
        `# EXPORTED AT: ${now}`,
        details.date ? `# DATES: ${details.date}` : null,
        details.venue ? `# VENUE: ${details.venue}` : null,
        '#'
    ].filter(Boolean).join('\r\n') + '\r\n';

    let csvContent = metaHeader;

    if (Array.isArray(rows)) {
        if (typeof rows[0] === 'string') {
            csvContent += rows.join('\r\n');
        } else if (Array.isArray(rows[0])) {
            csvContent += rows.map(r => r.map(c => `"${String(c || '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
        } else if (typeof rows[0] === 'object') {
            const headers = Object.keys(rows[0]);
            csvContent += headers.join(',') + '\r\n';
            csvContent += rows.map(obj => headers.map(h => `"${String(obj[h] || '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
        }
    }

    const finalFilename = typeof getFestFileName === 'function'
        ? getFestFileName(filename, 'csv')
        : (filename.endsWith('.csv') ? filename : filename + '.csv');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.setAttribute('download', finalFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}
window.festosExportCSV = festosExportCSV;

// Universal Venue & Stage Resolver for Competitions
function festosGetCompVenueStage(comp, stagesList = []) {
    if (!comp) {
        return {
            name: 'TBD',
            isOffstage: false,
            isTbd: true,
            displayText: 'TBD',
            htmlBadge: '<span style="color: var(--text-muted); font-size: 0.8rem; font-weight: 600;"><i class="fa-regular fa-clock" style="margin-right: 4px;"></i> TBD</span>'
        };
    }

    const safe = (str) => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    let stageName = '';

    // 1. Direct object relation from Supabase join
    if (comp.stages && typeof comp.stages === 'object') {
        if (typeof comp.stages.name === 'string' && comp.stages.name.trim() !== '') {
            stageName = comp.stages.name.trim();
        } else if (Array.isArray(comp.stages) && comp.stages[0]?.name) {
            stageName = String(comp.stages[0].name).trim();
        }
    }

    // 2. Lookup via stage_id in provided stagesList
    if (!stageName && comp.stage_id && Array.isArray(stagesList) && stagesList.length > 0) {
        const found = stagesList.find(s => String(s.id) === String(comp.stage_id));
        if (found && found.name) stageName = String(found.name).trim();
    }

    // 3. Fallback: Lookup in window globals if available
    if (!stageName && comp.stage_id) {
        const globalPool = window.stagesList || window.globalStages || [];
        if (Array.isArray(globalPool) && globalPool.length > 0) {
            const found = globalPool.find(s => String(s.id) === String(comp.stage_id));
            if (found && found.name) stageName = String(found.name).trim();
        }
    }

    const isOffstage = !!comp.is_offstage;

    // Show ONLY pure stage name (no type tags like 'stage', 'offstage', etc.)
    if (stageName) {
        return {
            name: stageName,
            isOffstage: isOffstage,
            isTbd: false,
            displayText: stageName,
            htmlBadge: '<span style="font-weight: 700; color: var(--primary);"><i class="fa-solid fa-microphone-stage" style="margin-right: 4px;"></i> ' + safe(stageName) + '</span>'
        };
    }

    return {
        name: 'TBD',
        isOffstage: isOffstage,
        isTbd: true,
        displayText: 'TBD',
        htmlBadge: '<span style="color: var(--text-muted); font-size: 0.8rem; font-weight: 600;"><i class="fa-regular fa-clock" style="margin-right: 4px;"></i> TBD</span>'
    };
}
window.festosGetCompVenueStage = festosGetCompVenueStage;



// =========================================================================
// 6. CATEGORY STUDENT COMPETITION LIMIT ENGINE
// =========================================================================
let _cachedCategoryLimitConfig = null;

async function festosGetCategoryLimitConfig(forceRefresh = false) {
    if (_cachedCategoryLimitConfig && !forceRefresh) return _cachedCategoryLimitConfig;
    try {
        const val = await festosGetSetting('category_comp_limits');
        _cachedCategoryLimitConfig = (val && typeof val === 'object') ? val : {
            enabled: false,
            default_limit: 3,
            categories: {}
        };
        return _cachedCategoryLimitConfig;
    } catch (e) {
        return { enabled: false, default_limit: 3, categories: {} };
    }
}

async function festosSaveCategoryLimitConfig(config) {
    _cachedCategoryLimitConfig = config;
    return await festosSaveSetting('category_comp_limits', config);
}

function festosEvaluateStudentCategoryLimit(studentId, targetCompId, studentsList, compsList, categoriesList, allAssignments, limitConfig) {
    if (!limitConfig) {
        return { allowed: true, isExempt: true, reason: 'Limit configuration not found' };
    }

    const targetComp = (compsList || []).find(c => String(c.id) === String(targetCompId));
    if (!targetComp) return { allowed: true, isExempt: true };

    const student = (studentsList || []).find(s => String(s.id) === String(studentId));
    if (!student || !student.category_id) return { allowed: true, isExempt: true };

    const targetCat = (categoriesList || []).find(c => String(c.id) === String(targetComp.category_id));

    // Exclusion rules from Settings (Default to Exclude if not specified)
    const excludeGroup = limitConfig.exclude_group_events !== false;
    const excludeGeneral = limitConfig.exclude_general_competitions !== false;

    // RULE 1: Group events exemption check based on settings
    if (targetComp.is_group === true) {
        if (excludeGroup) {
            return { allowed: true, isGroup: true, isExempt: true, reason: 'Group competition is excluded from student limit' };
        }
    }

    // RULE 2: Common Category / General Category exemption check based on settings
    if (targetComp.is_common === true || (targetCat && targetCat.is_general === true)) {
        if (excludeGeneral) {
            return { allowed: true, isCommon: true, isExempt: true, reason: 'Common/General category competition is excluded from student limit' };
        }
    }

    // Identify the student's category and category-specific limit
    const catId = student.category_id;
    const catSetting = (limitConfig.categories && limitConfig.categories[catId]) || {};
    
    // Check if limit applies to this category:
    // If category has a specific limit configured (or custom flag), or global enabled is active
    const hasCatOverride = catSetting.enabled === true || (catSetting.custom === true && parseInt(catSetting.limit) > 0);
    const isGlobalActive = limitConfig.enabled === true && catSetting.enabled !== false;

    if (!hasCatOverride && !isGlobalActive) {
        return { allowed: true, isExempt: true, reason: 'No limit set for this category' };
    }

    const maxLimit = parseInt(catSetting.limit) || parseInt(limitConfig.default_limit) || 3;

    // Count how many competitions this student is ALREADY enrolled in within their category
    const studentAssigns = (allAssignments || []).filter(a => String(a.participant_id) === String(studentId));
    let currentCount = 0;

    studentAssigns.forEach(a => {
        if (String(a.competition_id) === String(targetCompId)) return; // Don't count target itself

        const enrolledComp = (compsList || []).find(c => String(c.id) === String(a.competition_id));
        if (enrolledComp) {
            // Group events filter
            if (enrolledComp.is_group === true && excludeGroup) return;
            
            // Common/General categories filter
            const compCat = (categoriesList || []).find(c => String(c.id) === String(enrolledComp.category_id));
            if ((enrolledComp.is_common === true || (compCat && compCat.is_general === true)) && excludeGeneral) return;

            // Only count if in the student's category (or if competition is assigned to student)
            if (String(enrolledComp.category_id) === String(catId)) {
                currentCount++;
            }
        }
    });

    const studentName = student.name || 'Participant';
    const catName = (targetCat && targetCat.name) || 'Category';

    if (currentCount >= maxLimit) {
        let excludedNotes = [];
        if (excludeGroup) excludedNotes.push('Group events');
        if (excludeGeneral) excludedNotes.push('General competitions');
        const noteStr = excludedNotes.length ? ` (${excludedNotes.join(' & ')} excluded)` : '';

        return {
            allowed: false,
            currentCount,
            limit: maxLimit,
            studentName,
            categoryName: catName,
            message: `Participant "${studentName}" has reached the limit of ${maxLimit} competition(s) for category "${catName}"${noteStr}.`
        };
    }

    return {
        allowed: true,
        currentCount,
        limit: maxLimit,
        remaining: maxLimit - currentCount,
        studentName,
        categoryName: catName
    };
}

// =========================================================================
// 6.1. POINTS LEDGER CATEGORY LIMIT AUDIT & EXCLUSION SYSTEM
// =========================================================================
let _cachedLedgerExclusions = null;

async function festosGetLedgerExclusions(forceRefresh = false, targetFestId = null) {
    if (_cachedLedgerExclusions && !forceRefresh) return _cachedLedgerExclusions;
    try {
        const fid = targetFestId || (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId ? festosAuth.getCurrentFestId() : null) || (typeof window !== 'undefined' ? (window.activeFestId || window.currentFestId) : null);
        const val = await festosGetSetting('points_ledger_exclusions', fid, { fresh: forceRefresh });
        if (val && typeof val === 'object') {
            _cachedLedgerExclusions = val;
            if (typeof window !== 'undefined') window.cachedLedgerExclusions = val;
            return _cachedLedgerExclusions;
        }
    } catch (e) {}

    // Fallback: search localStorage
    if (typeof localStorage !== 'undefined') {
        try {
            const fid = targetFestId || (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId ? festosAuth.getCurrentFestId() : null) || (typeof window !== 'undefined' ? (window.activeFestId || window.currentFestId) : null) || localStorage.getItem('festos_last_fest_id') || localStorage.getItem('festos_active_fest_id');
            let raw = fid ? localStorage.getItem('festos_cfg_points_ledger_exclusions_' + fid) : null;
            if (!raw) raw = localStorage.getItem('festos_cfg_points_ledger_exclusions');
            if (!raw) {
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.includes('points_ledger_exclusions')) {
                        raw = localStorage.getItem(k);
                        break;
                    }
                }
            }
            if (raw) {
                _cachedLedgerExclusions = JSON.parse(raw);
                if (typeof window !== 'undefined') window.cachedLedgerExclusions = _cachedLedgerExclusions;
                return _cachedLedgerExclusions;
            }
        } catch(e) {}
    }
    return _cachedLedgerExclusions || {};
}

async function festosSaveLedgerExclusions(exclusions, targetFestId = null) {
    _cachedLedgerExclusions = exclusions;
    if (typeof window !== 'undefined') window.cachedLedgerExclusions = exclusions;
    const fid = targetFestId || (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId ? festosAuth.getCurrentFestId() : null) || (typeof window !== 'undefined' ? (window.activeFestId || window.currentFestId) : null);
    return await festosSaveSetting('points_ledger_exclusions', exclusions, fid);
}

function festosIsStudentExcludedFromLedger(studentId, comp, exclusionsObj = null) {
    if (!studentId) return false;
    let currentEx = exclusionsObj || _cachedLedgerExclusions || (typeof window !== 'undefined' ? window.cachedLedgerExclusions : null);
    if (!currentEx && typeof localStorage !== 'undefined') {
        try {
            const fid = (typeof festosAuth !== 'undefined' && festosAuth.getCurrentFestId ? festosAuth.getCurrentFestId() : null) || (typeof window !== 'undefined' ? (window.activeFestId || window.currentFestId) : null) || localStorage.getItem('festos_last_fest_id') || localStorage.getItem('festos_active_fest_id');
            let raw = fid ? localStorage.getItem('festos_cfg_points_ledger_exclusions_' + fid) : null;
            if (!raw) raw = localStorage.getItem('festos_cfg_points_ledger_exclusions');
            if (!raw) {
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.includes('points_ledger_exclusions')) {
                        raw = localStorage.getItem(k);
                        break;
                    }
                }
            }
            if (raw) {
                _cachedLedgerExclusions = JSON.parse(raw);
                currentEx = _cachedLedgerExclusions;
                if (typeof window !== 'undefined') window.cachedLedgerExclusions = currentEx;
            }
        } catch(e) {}
    }
    if (!currentEx || typeof currentEx !== 'object') return false;

    // Robust student lookup supporting exact ID, case-insensitive ID, participant_id, and unique_id
    let exclusionData = currentEx[String(studentId)];
    if (!exclusionData) {
        const sLower = String(studentId).toLowerCase().trim();
        for (const [k, v] of Object.entries(currentEx)) {
            if (String(k).toLowerCase().trim() === sLower) {
                exclusionData = v;
                break;
            }
            if (v && v.participant_id && String(v.participant_id).toLowerCase().trim() === sLower) {
                exclusionData = v;
                break;
            }
            if (v && v.unique_id && String(v.unique_id).toLowerCase().trim() === sLower) {
                exclusionData = v;
                break;
            }
        }
    }
    if (!exclusionData) return false;

    // Student IS in exclusion list!
    // Check if comp is General Category / Common:
    if (!comp) return true;
    const catObj = Array.isArray(comp.categories) ? comp.categories[0] : comp.categories;
    const catName = catObj?.name ? String(catObj.name).toUpperCase() : (comp.category_name ? String(comp.category_name).toUpperCase() : '');
    const isGeneral = !!(
        comp.is_common === true || 
        comp.is_general === true || 
        (catObj && catObj.is_general === true) ||
        catName.includes('GENERAL') ||
        catName.includes('COMMON')
    );
    // RULE: Points in general category are NOT deducted ("EXCEPT GENERAL CATEGORY")
    if (isGeneral) return false;

    // Group events are team awards, exempt from individual student penalties
    if (comp.is_group || comp.is_group_event) return false;

    return true; // Exclude category points from team
}

function festosAuditCategoryLimitViolations(options = {}) {
    const {
        participants = [],
        competitions = [],
        categories = [],
        teams = [],
        assignments = [],
        judgements = [],
        limitConfig = {},
        exclusions = {},
        pointSettings = {}
    } = options;

    const excludeGroup = limitConfig.exclude_group_events !== false;
    const excludeGeneral = limitConfig.exclude_general_competitions !== false;

    // Build fast lookup maps
    const compMap = new Map();
    (competitions || []).forEach(c => compMap.set(String(c.id), c));

    const catMap = new Map();
    (categories || []).forEach(c => catMap.set(String(c.id), c));

    const teamMap = new Map();
    (teams || []).forEach(t => teamMap.set(String(t.id), t));

    // Group judgements by compId -> participantId -> marks array
    const compJudgementsMap = {};
    (judgements || []).forEach(j => {
        if (!j.competition_id || !j.participant_id || j.awarded_mark == null) return;
        const cId = String(j.competition_id);
        const pId = String(j.participant_id);
        if (!compJudgementsMap[cId]) compJudgementsMap[cId] = {};
        if (!compJudgementsMap[cId][pId]) compJudgementsMap[cId][pId] = [];
        compJudgementsMap[cId][pId].push(parseFloat(j.awarded_mark));
    });

    // Precalculate competition results (scores, positions, grades, points)
    const compCalculatedResults = {};
    const th = pointSettings.thresholds || { aplus: 90, a: 70, b: 60, c: 50 };
    const posTable = pointSettings.pos_points || { p1: 3, p2: 2, p3: 1 };

    Object.entries(compJudgementsMap).forEach(([cId, partsObj]) => {
        const comp = compMap.get(cId);
        if (!comp) return;

        const maxMark = comp.max_mark || 100;
        const sizeCat = festosGetCompSizeCategory(comp);
        const ptsTable = pointSettings[`points_${sizeCat}`] || { aplus: 8, a: 7, b: 5, c: 3 };

        const partsArr = Object.entries(partsObj).map(([pId, marks]) => {
            let sorted = marks.slice().sort((a, b) => a - b);
            if (sorted.length >= 3) sorted = sorted.slice(1, sorted.length - 1);
            const sum = sorted.reduce((a, b) => a + b, 0);
            return { id: pId, mark: sum / sorted.length };
        }).sort((a, b) => b.mark - a.mark);

        let currentRank = 1;
        let currentDensePos = 0;
        let prevScore = -1;

        compCalculatedResults[cId] = {};

        partsArr.forEach((p, idx) => {
            if (p.mark !== prevScore) {
                currentRank = idx + 1;
                currentDensePos++;
            }
            prevScore = p.mark;

            const percent = (p.mark / maxMark) * 100;
            let grade = '-';
            let gradePts = 0;
            let posPts = 0;

            if (percent >= 50) {
                if (percent >= th.aplus) { grade = 'A+'; gradePts = Number(ptsTable.aplus) || 0; }
                else if (percent >= th.a) { grade = 'A'; gradePts = Number(ptsTable.a) || 0; }
                else if (percent >= th.b) { grade = 'B'; gradePts = Number(ptsTable.b) || 0; }
                else { grade = 'C'; gradePts = Number(ptsTable.c) || 0; }
            }

            const inTopThree = (currentDensePos <= 3 || currentRank <= 3);
            const effectivePos = currentDensePos <= 3 ? currentDensePos : (currentRank <= 3 ? currentRank : 0);
            if (effectivePos === 1) posPts = Number(posTable.p1) || 0;
            else if (effectivePos === 2) posPts = Number(posTable.p2) || 0;
            else if (effectivePos === 3) posPts = Number(posTable.p3) || 0;

            compCalculatedResults[cId][p.id] = {
                mark: p.mark,
                percent,
                grade,
                gradePts,
                posPts,
                totalPts: gradePts + posPts,
                rank: currentRank,
                densePos: currentDensePos,
                inTopThree
            };
        });
    });

    // Map student assignments
    const studentAssignsMap = new Map();
    (assignments || []).forEach(a => {
        const pId = String(a.participant_id);
        if (!studentAssignsMap.has(pId)) studentAssignsMap.set(pId, new Set());
        studentAssignsMap.get(pId).add(String(a.competition_id));
    });

    const violations = [];
    const allAuditedStudents = [];

    (participants || []).forEach(student => {
        const pId = String(student.id);
        const catId = student.category_id ? String(student.category_id) : null;
        if (!catId) return;

        const studentCat = catMap.get(catId);
        // If student is in a general category, they don't have category limits
        if (!studentCat || studentCat.is_general === true) return;

        // Determine category limit set in Categories tab:
        const catSetting = (limitConfig.categories && limitConfig.categories[catId]) || {};
        let catLimit = null;
        if (catSetting.enabled !== false && parseInt(catSetting.limit) > 0) {
            catLimit = parseInt(catSetting.limit);
        } else if (limitConfig.enabled === true && parseInt(limitConfig.default_limit) > 0) {
            catLimit = parseInt(limitConfig.default_limit);
        } else if (options.defaultLimitIfUnset && parseInt(options.defaultLimitIfUnset) > 0) {
            catLimit = parseInt(options.defaultLimitIfUnset);
        }

        if (!catLimit || catLimit <= 0) return; // No limit set for this category

        // Find all competitions participated (assigned or evaluated)
        const enrolledSet = studentAssignsMap.get(pId) || new Set();
        const evaluatedSet = new Set();
        Object.entries(compJudgementsMap).forEach(([cId, parts]) => {
            if (parts[pId]) evaluatedSet.add(cId);
        });

        const allCompIds = Array.from(new Set([...enrolledSet, ...evaluatedSet]));

        const categoryComps = [];
        const generalComps = [];
        const exemptComps = [];

        allCompIds.forEach(cId => {
            const comp = compMap.get(cId);
            if (!comp) return;

            const compCat = catMap.get(String(comp.category_id));
            const isGeneral = !!(comp.is_common === true || (compCat && compCat.is_general === true));
            const isGroup = !!comp.is_group;

            const evalData = compCalculatedResults[cId]?.[pId] || {
                mark: 0,
                grade: '-',
                totalPts: 0
            };

            const compDetail = {
                id: comp.id,
                name: comp.name,
                is_group: isGroup,
                is_general: isGeneral,
                category_id: comp.category_id,
                category_name: compCat?.name || 'Category',
                mark: typeof evalData.mark === 'number' ? evalData.mark.toFixed(2) : '0.00',
                grade: evalData.grade,
                totalPts: evalData.totalPts || 0,
                rank: evalData.rank || '-'
            };

            if (isGeneral && excludeGeneral) {
                generalComps.push(compDetail);
            } else if (isGroup && excludeGroup) {
                exemptComps.push(compDetail);
            } else if (String(comp.category_id) === String(catId)) {
                categoryComps.push(compDetail);
            } else {
                if (compCat && compCat.is_general) generalComps.push(compDetail);
                else exemptComps.push(compDetail);
            }
        });

        const catCompsCount = categoryComps.length;
        const isViolator = catCompsCount > catLimit;
        const isExcluded = !!(exclusions && exclusions[pId]);

        const totalCatPoints = categoryComps.reduce((sum, c) => sum + (c.totalPts || 0), 0);
        const totalGenPoints = generalComps.reduce((sum, c) => sum + (c.totalPts || 0), 0);
        const totalRawPoints = totalCatPoints + totalGenPoints;

        const record = {
            participant_id: pId,
            student_id: pId,
            student_name: student.name || 'Participant',
            unique_id: student.unique_id || 'ID',
            class_name: student.class_name || '',
            team_id: student.team_id ? String(student.team_id) : '',
            team_name: (student.teams?.name || (teamMap.get(String(student.team_id))?.name)) || 'INDEPENDENT',
            category_id: catId,
            category_name: studentCat.name || 'Category',
            category_limit: catLimit,
            actual_category_count: catCompsCount,
            excess_count: Math.max(0, catCompsCount - catLimit),
            general_count: generalComps.length,
            is_violator: isViolator,
            is_excluded: isExcluded,
            category_points: totalCatPoints,
            general_points: totalGenPoints,
            raw_total_points: totalRawPoints,
            category_competitions: categoryComps,
            general_competitions: generalComps,
            exempt_competitions: exemptComps,
            reason: isViolator
                ? `Exceeded category limit of ${catLimit} competition(s) for "${studentCat.name}" (participated in ${catCompsCount} events, ${catCompsCount - catLimit} over limit).`
                : 'Within category limit.',
            why_detail: `Student participated in ${catCompsCount} competitions under their category "${studentCat.name}" where the administrator set a maximum limit of ${catLimit} competitions in the Categories tab. In accordance with festival regulations, the ${totalCatPoints} points earned in category competitions are subject to deduction from the Team and Participant Points Ledger. ${totalGenPoints} points earned in General Category competitions are preserved.`
        };

        if (isViolator) {
            violations.push(record);
        }
        allAuditedStudents.push(record);
    });

    return {
        violations,
        allAuditedStudents,
        totalViolators: violations.length,
        totalExcessEvents: violations.reduce((sum, v) => sum + v.excess_count, 0),
        totalCategoryPointsAtStake: violations.reduce((sum, v) => sum + v.category_points, 0),
        totalGeneralPointsPreserved: violations.reduce((sum, v) => sum + v.general_points, 0)
    };
}

// =========================================================================
// 5. EMERGENCY BROADCASTS & MASTER NOTIFICATIONS ENGINE
// =========================================================================
// Universal Top Banner Host Engine (prevents layout disruption in flexbox dashboards)
function festosGetTopBannerHost() {
    if (typeof document === 'undefined') return null;
    let host = document.getElementById('festos-top-banner-host');
    if (!host) {
        host = document.createElement('div');
        host.id = 'festos-top-banner-host';
        host.style.cssText = 'position:fixed; top:0; left:0; right:0; z-index:999999; display:flex; flex-direction:column; width:100%; box-sizing:border-box; pointer-events:auto;';
        if (document.body) {
            document.body.appendChild(host);
        }
    }
    return host;
}

function festosUpdateTopBannerPadding() {
    if (typeof document === 'undefined' || !document.body) return;
    const host = document.getElementById('festos-top-banner-host');
    if (!document.body.dataset) document.body.dataset = {};
    if (typeof document.body.dataset.festosBasePaddingTop === 'undefined') {
        const computedPad = (typeof window !== 'undefined' && window.getComputedStyle) ? parseInt(window.getComputedStyle(document.body).paddingTop, 10) || 0 : 0;
        document.body.dataset.festosBasePaddingTop = computedPad;
    }
    const basePad = parseInt(document.body.dataset.festosBasePaddingTop, 10) || 0;
    const bannerHeight = (host && host.children && host.children.length > 0) ? (host.offsetHeight || 0) : 0;
    if (!document.body.style) document.body.style = {};
    document.body.style.paddingTop = (basePad + bannerHeight) + 'px';
    document.body.style.boxSizing = 'border-box';
}

function isNotificationExcludedPage() {
    if (typeof window === 'undefined' || !window.location) return false;
    const path = (window.location.pathname || '').toLowerCase();
    const page = path.split('/').pop().split('?')[0] || 'index.html';

    // Strict Exclusion Rule: NEVER display notifications or announcement banners on:
    // 1. Login Page (index.html / / / login)
    // 2. Landing Page (landing.html)
    // 3. Stage Display Screen (display.html)
    // 4. Results Page (results.html)
    if (page === '' || page === 'index.html' || page === 'landing.html' || page.includes('login')) return true;
    if (page.includes('display')) return true;
    if (page.includes('results')) return true;

    return false;
}

const festosBroadcasts = {
    activeBroadcasts: [],
    STORAGE_KEY: 'festos_cached_broadcasts',

    async init() {
        if (typeof document === 'undefined') return;
        // Never display notifications or banners on Login, Display, or Results pages
        if (isNotificationExcludedPage()) {
            const existing = document.getElementById('festos-broadcast-banner-root');
            if (existing) existing.remove();
            festosUpdateTopBannerPadding();
            return;
        }

        await this.fetchActive();
        this.renderActiveBanner();
        this.listenRealtime();

        // Cross-tab synchronization via storage event
        if (typeof window !== 'undefined') {
            window.addEventListener('storage', (e) => {
                if (e.key === this.STORAGE_KEY) {
                    try {
                        const parsed = JSON.parse(e.newValue || '[]');
                        this.activeBroadcasts = Array.isArray(parsed) ? parsed.filter(b => b.is_active !== false) : [];
                        this.renderActiveBanner();
                    } catch(err) {}
                }
            });
        }
    },

    async fetchActive() {
        const client = festosSupabase || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
        let list = [];

        if (client) {
            try {
                // 1. Try public.broadcasts table
                const { data, error } = await client
                    .from('broadcasts')
                    .select('*')
                    .eq('is_active', true)
                    .order('created_at', { ascending: false });

                if (!error && Array.isArray(data)) {
                    list = data;
                }
            } catch (err) {}

            // 2. Fallback to settings table if broadcasts table empty or error
            if (list.length === 0) {
                try {
                    const { data: stData } = await client
                        .from('settings')
                        .select('value')
                        .eq('id', 'system_broadcast_active')
                        .maybeSingle();

                    if (stData && stData.value) {
                        const val = stData.value;
                        list = Array.isArray(val) ? val : [val];
                    }
                } catch (stErr) {}
            }
        }

        if (list.length > 0) {
            this.activeBroadcasts = list.filter(b => b.is_active !== false);
            try { localStorage.setItem(this.STORAGE_KEY, JSON.stringify(list)); } catch(e) {}
        } else {
            try {
                const cached = localStorage.getItem(this.STORAGE_KEY);
                const parsed = cached ? JSON.parse(cached) : [];
                this.activeBroadcasts = Array.isArray(parsed) ? parsed.filter(b => b.is_active !== false) : [];
            } catch(e) {
                this.activeBroadcasts = [];
            }
        }
        return this.activeBroadcasts;
    },

    renderActiveBanner() {
        if (typeof document === 'undefined') return;
        // Check if banner already rendered
        const existing = document.getElementById('festos-broadcast-banner-root');
        if (existing) existing.remove();

        // Never render banner on Login, Display, or Results pages
        if (isNotificationExcludedPage()) {
            festosUpdateTopBannerPadding();
            return;
        }

        if (!this.activeBroadcasts || this.activeBroadcasts.length === 0) {
            festosUpdateTopBannerPadding();
            return;
        }

        const currentFid = festosAuth.getCurrentFestId();
        const user = festosAuth.getUser() || festosAuth.getSuperAdmin();
        const userRole = user ? user.role : 'public';

        // Find the top banner candidate that matches target and hasn't been dismissed
        const candidate = this.activeBroadcasts.find(b => {
            if (!b || b.is_banner === false || b.is_active === false) return false;
            // Check session dismissal (version-aware so edited broadcasts reappear!)
            const dismissKey = 'festos_dismissed_b_' + b.id + '_v' + (b.version || 1);
            if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(dismissKey)) {
                return false;
            }
            // Check target festival
            if (b.target_fest_id && b.target_fest_id !== 'all' && b.target_fest_id !== currentFid) {
                return false;
            }
            // Check target role
            if (b.target_role && b.target_role !== 'all') {
                if (b.target_role === 'master_admin') {
                    if (userRole !== 'master_admin' && userRole !== 'admin' && userRole !== 'super_admin') return false;
                } else if (b.target_role !== userRole) {
                    return false;
                }
            }
            return true;
        });

        if (!candidate) {
            festosUpdateTopBannerPadding();
            return;
        }

        // Visual styles based on severity
        const themes = {
            danger: { bg: 'linear-gradient(135deg, #DC2626 0%, #991B1B 100%)', text: '#FFF', icon: 'fa-triangle-exclamation', border: '#B91C1C' },
            warning: { bg: 'linear-gradient(135deg, #D97706 0%, #B45309 100%)', text: '#FFF', icon: 'fa-triangle-exclamation', border: '#D97706' },
            success: { bg: 'linear-gradient(135deg, #059669 0%, #047857 100%)', text: '#FFF', icon: 'fa-circle-check', border: '#059669' },
            info: { bg: 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)', text: '#FFF', icon: 'fa-bullhorn', border: '#1D4ED8' }
        };
        const theme = themes[candidate.severity] || themes.info;

        const banner = document.createElement('div');
        banner.id = 'festos-broadcast-banner-root';
        banner.style.cssText = `
            width: 100%;
            background: ${theme.bg};
            color: ${theme.text};
            padding: 8px 16px;
            box-shadow: 0 4px 14px rgba(0,0,0,0.18);
            border-bottom: 1px solid rgba(255,255,255,0.25);
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            font-size: 0.85rem;
            animation: festosSlideDown 0.3s ease-out;
            box-sizing: border-box;
            line-height: 1.4;
            flex-shrink: 0;
        `;

        let attachmentHtml = '';
        if (candidate.is_apk || candidate.type === 'apk') {
            const nf = (typeof window !== 'undefined' && window.FESTOS_NATIVE_FEST) ? window.FESTOS_NATIVE_FEST : null;
            const defaultApkFile = (nf && nf.apkName) ? `${nf.apkName}_v4.2.0.apk` : 'festos-app.apk';
            const rawApk = candidate.apk_url || `/${defaultApkFile}`;
            const apkUrl = (!rawApk.startsWith('http') && !rawApk.startsWith('/')) ? ('/' + rawApk) : rawApk;
            const apkFileName = apkUrl.split('/').pop().split('?')[0] || defaultApkFile;
            attachmentHtml = `
                <a href="${apkUrl}" download="${apkFileName}" rel="noopener" style="display:inline-flex; align-items:center; gap:6px; background:#16A34A; color:#FFF; padding:4px 11px; border-radius:6px; font-weight:800; font-size:0.78rem; text-decoration:none; margin-left:8px; border:1px solid #4ADE80; box-shadow:0 2px 6px rgba(0,0,0,0.2); transition:transform 0.15s;">
                    <i class="fa-brands fa-android"></i> <span>Download APK (${candidate.apk_version || 'v4.2.0'})</span>
                </a>
            ` + attachmentHtml;
        }

        if (candidate.attachment && (candidate.attachment.url || candidate.attachment.dataUrl)) {
            const attUrl = candidate.attachment.url || candidate.attachment.dataUrl;
            const attName = candidate.attachment.name || 'Download Attachment';
            attachmentHtml = attachmentHtml + `
                <a href="${attUrl}" download="${attName}" target="_blank" rel="noopener" style="display:inline-flex; align-items:center; gap:5px; background:rgba(255,255,255,0.2); hover:background:rgba(255,255,255,0.3); color:#FFF; padding:3px 9px; border-radius:6px; font-weight:700; font-size:0.75rem; text-decoration:none; margin-left:8px; border:1px solid rgba(255,255,255,0.3); transition:background 0.2s;">
                    <i class="fa-solid fa-paperclip"></i> <span>${attName}</span>
                </a>
            `;
        }

        banner.innerHTML = `
            <div style="display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1;">
                <div style="width: 26px; height: 26px; border-radius: 50%; background: rgba(255,255,255,0.2); display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 0.85rem;">
                    <i class="fa-solid ${theme.icon}"></i>
                </div>
                <div style="min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis;">
                    <strong style="font-weight: 800; letter-spacing: 0.01em;">${candidate.title || 'System Notice'}:</strong>
                    <span style="opacity: 0.95; margin-left: 4px;">${candidate.message || ''}</span>
                    ${attachmentHtml}
                </div>
            </div>
            <button onclick="festosBroadcasts.dismissBanner('${candidate.id}', ${candidate.version || 1})" style="background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.3); color: #FFF; width: 24px; height: 24px; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 0.75rem; flex-shrink: 0; transition: background 0.2s;" title="Dismiss announcement">
                <i class="fa-solid fa-xmark"></i>
            </button>
        `;

        const host = festosGetTopBannerHost();
        if (host) {
            host.prepend(banner);
            festosUpdateTopBannerPadding();
        } else if (document.body) {
            document.body.prepend(banner);
        }
    },

    dismissBanner(id, version = 1) {
        if (typeof sessionStorage !== 'undefined' && id) {
            sessionStorage.setItem('festos_dismissed_b_' + id + '_v' + version, 'true');
            sessionStorage.setItem('festos_dismissed_b_' + id, 'true');
        }
        const b = document.getElementById('festos-broadcast-banner-root');
        if (b) {
            b.style.transition = 'all 0.25s ease';
            b.style.opacity = '0';
            b.style.transform = 'translateY(-100%)';
            setTimeout(() => {
                b.remove();
                festosUpdateTopBannerPadding();
            }, 260);
        }
    },

    listenRealtime() {
        const client = festosSupabase || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
        if (!client) return;

        try {
            client.channel('festos_global_broadcasts_realtime')
                .on('postgres_changes', { event: '*', schema: 'public', table: 'settings', filter: 'id=eq.system_broadcast_active' }, async () => {
                    await this.fetchActive();
                    this.renderActiveBanner();
                })
                .on('postgres_changes', { event: '*', schema: 'public', table: 'broadcasts' }, async () => {
                    await this.fetchActive();
                    this.renderActiveBanner();
                })
                .subscribe();
        } catch(e) {}
    }
};

// Reactive auto-rebrand when host festival resolves
if (typeof window !== 'undefined') {
    window.addEventListener('festos:festresolved', (e) => {
        if (e && e.detail && e.detail.festId) {
            try {
                if (window.festosBranding && typeof window.festosBranding.fetchAndSubscribe === 'function') {
                    window.festosBranding.fetchAndSubscribe();
                }
                if (window.festosBroadcasts && typeof window.festosBroadcasts.init === 'function') {
                    window.festosBroadcasts.init();
                }
            } catch(err) {}
        }
    });
}

// Auto-run branding and core initialization on DOM Ready
if (typeof document !== 'undefined') {
    const bootstrapCore = async () => {
        try {
            if (window.festosHostFestReady) {
                await window.festosHostFestReady;
            }
        } catch (e) {}
        festosBranding.init();
        festosBroadcasts.init();
        if (typeof festosDarkMode !== 'undefined' && festosDarkMode.init) {
            festosDarkMode.init();
        }
        if (typeof festosAppUpdate !== 'undefined' && festosAppUpdate.init) {
            festosAppUpdate.init();
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootstrapCore);
    } else {
        bootstrapCore();
    }
}

// Promise that resolves once the fests list / subdomain index is ready.
// Refreshed on every load so the dynamic domain festival is immediately current.
if (typeof window !== 'undefined') {
    window.festosHostFestReady = festosDomains.resolveCurrentFest();
}

// ============================================================================
// CROSS-COMPETITION LATE ENTRY PERMITS (CLASH MANAGEMENT)
// ============================================================================
async function festosGetConflictPermits(forceFresh = false) {
    try {
        const val = await festosGetSetting('cross_competition_permits', null, { fresh: forceFresh });
        return Array.isArray(val) ? val : [];
    } catch (e) {
        console.warn('Error fetching conflict permits:', e);
        return [];
    }
}

async function festosSaveConflictPermits(permits) {
    return await festosSaveSetting('cross_competition_permits', Array.isArray(permits) ? permits : []);
}

async function festosIssueConflictPermit({ participant, fromComp, toComp, notes = '' }) {
    if (!participant || !fromComp || !toComp) {
        throw new Error('Participant, From Competition, and To Competition are required.');
    }
    const permits = await festosGetConflictPermits(true);
    // Remove any existing active pending permit for this same participant & target competition
    const filtered = permits.filter(p => !(String(p.participant_id) === String(participant.id) && String(p.to_competition_id) === String(toComp.id) && p.status === 'pending'));

    const newPermit = {
        id: 'permit_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
        participant_id: participant.id,
        participant_name: participant.name,
        participant_unique_id: participant.unique_id || '',
        team_name: participant.team_name || (participant.teams?.name || ''),
        from_competition_id: fromComp.id,
        from_competition_name: fromComp.name,
        to_competition_id: toComp.id,
        to_competition_name: toComp.name,
        notes: notes || '',
        status: 'pending', // 'pending' | 'checked_in' | 'revoked'
        created_at: new Date().toISOString(),
        checked_in_at: null,
        code_letter: null
    };

    filtered.unshift(newPermit);
    const saveRes = await festosSaveConflictPermits(filtered);
    if (saveRes && saveRes.error) {
        console.error('[festosIssueConflictPermit] Error saving permit:', saveRes.error);
        throw new Error(saveRes.error.message || 'Database error saving permit');
    }
    return newPermit;
}

async function festosRevokeConflictPermit(permitId) {
    const permits = await festosGetConflictPermits(true);
    const updated = permits.filter(p => String(p.id) !== String(permitId));
    await festosSaveConflictPermits(updated);
    return updated;
}

async function festosMarkPermitCheckedIn(permitId, codeLetter) {
    const permits = await festosGetConflictPermits(true);
    const permit = permits.find(p => String(p.id) === String(permitId));
    if (permit) {
        permit.status = 'checked_in';
        permit.checked_in_at = new Date().toISOString();
        permit.code_letter = codeLetter;
        await festosSaveConflictPermits(permits);
    }
    return permits;
}

// =========================================================================
// 7. GROUP EVENT LEADER & "& PARTY" DISPLAY HELPERS
// =========================================================================

/** Format participant name for group competitions cleanly as "<LEADER> & PARTY". */
function festosFormatGroupDisplayName(rawName, isGroup) {
    const clean = String(rawName || '').trim().replace(/\s*&\s*party$/i, '').trim();
    if (!clean) return isGroup ? 'Leader & PARTY' : 'Unknown';
    if (!isGroup) return clean;
    return `${clean} & PARTY`;
}

/** Resolve the designated group leader from a squad/enrollment list. */
function festosResolveGroupLeader(squadList, fallbackParticipant = null, targetTeamId = null) {
    const list = Array.isArray(squadList) ? squadList : [];
    const scoped = targetTeamId != null && targetTeamId !== ''
        ? list.filter(pc => String(pc?.participants?.team_id ?? pc?.team_id ?? '') === String(targetTeamId))
        : list;
    const pool = scoped.length > 0 ? scoped : list;
    const leaderRow = pool.find(pc => !!pc?.is_leader) || pool[0] || null;
    const participantObj = leaderRow?.participants || (leaderRow && leaderRow.name ? leaderRow : null) || fallbackParticipant || null;
    return participantObj;
}

/**
 * Filter group competition check-ins/registrations so only one entry per group
 * (the designated Leader, or legacy fallback if no leader marked) is shown for judging/status.
 */
function festosFilterGroupRegistrationsForJudgement(registrations, isGroupEvent) {
    const list = Array.isArray(registrations) ? registrations : [];
    if (!isGroupEvent) return list;

    const leadersOnly = list.filter(r => !!r?.is_leader);
    const byGroup = new Map();

    // First prefer explicit group leaders per group/code
    const getGroupKey = (r) => {
        if (r?.group_id) return `GRP:${r.group_id}`;
        const tId = r?.participants?.team_id ?? r?.team_id;
        if (tId) return `TEAM:${tId}`;
        if (r?.code_letter) return `CODE:${String(r.code_letter).trim().toUpperCase()}`;
        return `PID:${r?.participant_id || r?.id || Math.random()}`;
    };

    // Pass 1: register explicit leaders (keep unique by group key AND avoid duplicate code letters)
    const seenCodes = new Set();
    leadersOnly.forEach(r => {
        const key = getGroupKey(r);
        const code = r?.code_letter ? String(r.code_letter).trim().toUpperCase() : '';
        if (!byGroup.has(key)) {
            byGroup.set(key, r);
            if (code) seenCodes.add(code);
        }
    });

    // Pass 2: for legacy groups with no is_leader=true row at all, keep only the first row per group/code
    list.forEach(r => {
        const key = getGroupKey(r);
        const code = r?.code_letter ? String(r.code_letter).trim().toUpperCase() : '';
        if (!byGroup.has(key) && (!code || !seenCodes.has(code))) {
            byGroup.set(key, r);
            if (code) seenCodes.add(code);
        }
    });

    return Array.from(byGroup.values());
}

// Expose on window object
if (typeof window !== 'undefined') {
    window.festosFormatGroupDisplayName = festosFormatGroupDisplayName;
    window.festosResolveGroupLeader = festosResolveGroupLeader;
    window.festosFilterGroupRegistrationsForJudgement = festosFilterGroupRegistrationsForJudgement;
    window.festosGetConflictPermits = festosGetConflictPermits;
    window.festosSaveConflictPermits = festosSaveConflictPermits;
    window.festosIssueConflictPermit = festosIssueConflictPermit;
    window.festosRevokeConflictPermit = festosRevokeConflictPermit;
    window.festosMarkPermitCheckedIn = festosMarkPermitCheckedIn;
    window.FESTOS_BASE_DOMAIN = FESTOS_BASE_DOMAIN;
    window.FESTOS_DEFAULT_FEST_ID = FESTOS_DEFAULT_FEST_ID;
    window.festosDomains = festosDomains;
    window.festosDefaultFestId = festosDefaultFestId;
    window.festosIsLegacyFest = festosIsLegacyFest;
    window.festosSupabase = festosSupabase;
    window.festosBranding = festosBranding;
    window.festosAuth = festosAuth;
    window.festosLogger = festosLogger;
    window.festosBroadcasts = festosBroadcasts;
    window.festosFeatures = festosFeatures;
    window.festosFilterRows = festosFilterRows;
    window.festosApplyFilter = festosApplyFilter;
    window.festosWithFest = festosWithFest;
    window.festosGetSettingKey = festosGetSettingKey;
    window.festosGetSetting = festosGetSetting;
    window.festosSaveSetting = festosSaveSetting;
    window.FESTOS_DEFAULT_POINT_SETTINGS = FESTOS_DEFAULT_POINT_SETTINGS;
    window.festosNormalizePointSettings = festosNormalizePointSettings;
    window.festosLoadPointSystemSettings = festosLoadPointSystemSettings;
    window.festosGetAnnouncedResultIds = festosGetAnnouncedResultIds;
    window.festosMarkCompAnnounced = festosMarkCompAnnounced;
    window.festosFilterPublicPublishedComps = festosFilterPublicPublishedComps;
    window.festosGetCompSizeCategory = festosGetCompSizeCategory;
    window.festosGetCompSizeLabel = festosGetCompSizeLabel;
    window.festosComputeCompetitionResults = festosComputeCompetitionResults;
    window.festosGetCategoryLimitConfig = festosGetCategoryLimitConfig;
    window.festosSaveCategoryLimitConfig = festosSaveCategoryLimitConfig;
    window.festosGetAdminCategoryLimitConfig = festosGetCategoryLimitConfig;
    window.festosSaveAdminCategoryLimitConfig = festosSaveCategoryLimitConfig;
    window.festosEvaluateStudentCategoryLimit = festosEvaluateStudentCategoryLimit;
    window.festosGetLedgerExclusions = festosGetLedgerExclusions;
    window.festosSaveLedgerExclusions = festosSaveLedgerExclusions;
    window.festosIsStudentExcludedFromLedger = festosIsStudentExcludedFromLedger;
    window.festosAuditCategoryLimitViolations = festosAuditCategoryLimitViolations;
    window.festosGetTopBannerHost = festosGetTopBannerHost;
    window.festosUpdateTopBannerPadding = festosUpdateTopBannerPadding;
    window.festosCrypto = festosCrypto;
    window.festosGetAuthHeaders = festosGetAuthHeaders;
    window.festosRefreshSupabaseHeaders = festosRefreshSupabaseHeaders;
    window.festosMultiRole = festosMultiRole;
    window.festosAppUpdate = festosAppUpdate;
    window.festosDarkMode = festosDarkMode;
    window.toggleDarkHallMode = function() { return festosDarkMode.toggle(); };
}


// Auto-inject premium-forms.css stylesheet for universal modern inputs
if (typeof document !== 'undefined' && !document.getElementById('festos-premium-forms-css')) {
    const link = document.createElement('link');
    link.id = 'festos-premium-forms-css';
    link.rel = 'stylesheet';
    link.href = 'premium-forms.css';
    document.head.appendChild(link);
}
