// =========================================================================
// FESTOS MASTER ADMIN: POSITION & PARTICIPANT STATUS REPORTS STUDIO
// Multi-choice filtering, live preview, A4 PDF preview, CSV & PDF export
// =========================================================================

(function (window) {
    'use strict';

    const MPR_STATE = {
        loaded: false,
        loading: false,
        mode: 'did_not_get', // 'did_not_get' | 'got_positions' | 'all_status'
        viewType: 'participant', // 'participant' | 'entry'
        includeUnpublished: false,
        compType: 'all', // 'all' | 'solo' | 'group'
        participationScope: 'all', // 'all' | 'enrolled' | 'evaluated' | 'zero'
        selectedPositions: new Set(['p1', 'p2', 'p3']),
        selectedCategories: new Set(), // empty = All
        selectedTeams: new Set(),      // empty = All
        selectedComps: new Set(),      // empty = All
        selectedClasses: new Set(),    // empty = All
        selectedStatuses: new Set(),   // empty = All (for all_status mode)
        search: '',
        page: 1,
        pageSize: 25,
        categories: [],
        teams: [],
        competitions: [],
        classes: [],
        entryRows: [],
        participantRows: [],
        lastFilteredRows: [],
        lastSummary: null
    };

    const POSITION_OPTIONS = [
        { key: 'p1', label: '1st Place', badge: '1ST', color: '#B45309', bg: '#FEF3C7', border: '#FCD34D' },
        { key: 'p2', label: '2nd Place', badge: '2ND', color: '#475569', bg: '#F1F5F9', border: '#CBD5E1' },
        { key: 'p3', label: '3rd Place', badge: '3RD', color: '#C2410C', bg: '#FFEDD5', border: '#FDBA74' },
        { key: 'graded', label: 'Any Grade (A+/A/B/C)', badge: 'GRADE', color: '#4338CA', bg: '#EEF2FF', border: '#C7D2FE' }
    ];

    const STATUS_OPTIONS = [
        { key: 'winner', label: 'Top 3 Winner (1st-3rd)' },
        { key: 'graded_no_podium', label: 'Graded (No Top 3)' },
        { key: 'no_position', label: 'Participated (No Position/Grade)' },
        { key: 'awaiting', label: 'Enrolled (Awaiting Results)' },
        { key: 'zero', label: 'Zero Enrollments' },
        { key: 'absent', label: 'Marked Absent' },
        { key: 'excluded', label: 'Excluded (Over-Limit)' }
    ];

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function getActiveFid() {
        if (typeof window.getActiveFestId === 'function') return window.getActiveFestId();
        if (window.festosAuth && typeof window.festosAuth.getCurrentFestId === 'function') {
            return window.festosAuth.getCurrentFestId();
        }
        return null;
    }

    function formatRankLabel(rank, effectivePos) {
        if (effectivePos === 1) return '1st Place';
        if (effectivePos === 2) return '2nd Place';
        if (effectivePos === 3) return '3rd Place';
        if (rank && rank > 0) return `Rank #${rank}`;
        return 'Not Evaluated';
    }

    function getPosBadgeHtml(effectivePos, rank) {
        if (effectivePos === 1) return '<span class="mpr-pill mpr-pill-gold">1ST PLACE</span>';
        if (effectivePos === 2) return '<span class="mpr-pill mpr-pill-silver">2ND PLACE</span>';
        if (effectivePos === 3) return '<span class="mpr-pill mpr-pill-bronze">3RD PLACE</span>';
        if (rank && rank > 0) return `<span class="mpr-pill mpr-pill-rank">RANK #${rank}</span>`;
        return '<span class="mpr-pill mpr-pill-muted">NO POSITION</span>';
    }

    // ---------------------------------------------------------------------
    // DATA LOADER & UNIFIED COMPUTATION (INDIVIDUAL + GROUP + UNENROLLED)
    // ---------------------------------------------------------------------
    async function loadMasterPositionReports(forceFresh = false) {
        if (MPR_STATE.loading) return;
        const container = document.getElementById('mpr-preview-tbody');
        if (MPR_STATE.loaded && !forceFresh && MPR_STATE.participantRows.length > 0) {
            renderMasterPositionReportUI();
            return;
        }

        MPR_STATE.loading = true;
        if (container) {
            container.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:2.5rem; color:var(--text-muted); font-weight:600;"><i class="fa-solid fa-spinner fa-spin" style="margin-right:6px;"></i> Loading participants, competitions, scores & statuses...</td></tr>';
        }

        try {
            const q = (p) => (typeof window.festQuery === 'function' ? window.festQuery(p) : p);
            const activeFid = getActiveFid();

            const [
                pointSettings,
                teamsRes,
                catsRes,
                compsRes,
                participantsRes,
                judgementsRes,
                pcRes,
                exclusions,
                classMapRaw
            ] = await Promise.all([
                typeof window.loadPointSettings === 'function' ? window.loadPointSettings() : Promise.resolve({}),
                q(supabaseClient.from('teams').select('*').order('name')),
                q(supabaseClient.from('categories').select('*').order('name')),
                q(supabaseClient.from('competitions').select('*, categories(id, name, is_general), stages(id, name, stage_no)')),
                q(supabaseClient.from('participants').select('*, teams(id, name), categories(id, name)').order('name')),
                q(supabaseClient.from('judgements').select('participant_id, competition_id, awarded_mark')),
                q(supabaseClient.from('participant_competitions').select('id, participant_id, competition_id, is_leader, is_present')),
                typeof window.festosGetLedgerExclusions === 'function' ? window.festosGetLedgerExclusions() : Promise.resolve({}),
                (typeof window.festosGetSetting === 'function' && activeFid)
                    ? window.festosGetSetting('participant_classes_' + activeFid).catch(() => ({}))
                    : Promise.resolve({})
            ]);

            const teams = teamsRes?.data || [];
            const cats = catsRes?.data || [];
            const comps = compsRes?.data || [];
            const participants = participantsRes?.data || [];
            const judgements = judgementsRes?.data || [];
            const assignments = pcRes?.data || [];
            const exclusionsMap = exclusions || window.cachedLedgerExclusions || {};
            const partClassMap = classMapRaw || {};
            const cfg = pointSettings || window.pointsAdminSettings || {};

            MPR_STATE.teams = teams;
            MPR_STATE.categories = cats;
            MPR_STATE.competitions = comps.slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));

            // Collect unique class names
            const classSet = new Set();
            participants.forEach(p => {
                const cls = p.class_name || partClassMap[p.id] || '';
                if (cls) classSet.add(String(cls).trim());
            });
            MPR_STATE.classes = Array.from(classSet).sort();

            const pMap = new Map();
            participants.forEach(p => {
                const enriched = {
                    ...p,
                    resolvedClass: p.class_name || partClassMap[p.id] || '',
                    resolvedTeamName: p.teams?.name || (teams.find(t => String(t.id) === String(p.team_id))?.name) || 'UNASSIGNED',
                    resolvedCatName: p.categories?.name || (cats.find(c => String(c.id) === String(p.category_id))?.name) || 'GENERAL'
                };
                pMap.set(String(p.id), enriched);
            });

            const compMap = new Map();
            comps.forEach(c => compMap.set(String(c.id), c));

            // Group raw judgements by competition -> participant
            const compMarksMap = {};
            judgements.forEach(j => {
                if (!j.competition_id || !j.participant_id || j.awarded_mark == null) return;
                const mark = parseFloat(j.awarded_mark);
                if (isNaN(mark)) return;
                const cId = String(j.competition_id);
                const pId = String(j.participant_id);
                if (!compMarksMap[cId]) compMarksMap[cId] = {};
                if (!compMarksMap[cId][pId]) compMarksMap[cId][pId] = [];
                compMarksMap[cId][pId].push(mark);
            });

            const th = cfg.thresholds || { aplus: 90, a: 70, b: 60, c: 50 };
            const posTable = cfg.pos_points || { p1: 3, p2: 2, p3: 1 };

            // Evaluate rankings per competition
            const compRankedByPart = {}; // compId -> { partId: rankedObj }
            const compRankedByTeam = {}; // compId -> { teamId: rankedObj }

            comps.forEach(comp => {
                const cId = String(comp.id);
                const marksByPart = compMarksMap[cId];
                if (!marksByPart) return;

                const rankedArr = Object.entries(marksByPart).map(([pId, arr]) => {
                    let sorted = arr.slice().sort((a, b) => a - b);
                    if (sorted.length >= 3) sorted = sorted.slice(1, sorted.length - 1);
                    const avg = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
                    return { pId, mark: avg };
                }).sort((a, b) => b.mark - a.mark);

                const limit = comp.max_participants || 1;
                const sizeCat = limit >= 4 ? 'large' : (limit >= 2 ? 'small' : 'solo');
                const ptsTable = cfg[`points_${sizeCat}`] || { aplus: 8, a: 7, b: 5, c: 3 };
                const maxMark = Number(comp.max_mark || 100);

                let currentRank = 1;
                let currentDensePos = 0;
                let prevScore = -1;

                compRankedByPart[cId] = {};
                compRankedByTeam[cId] = {};

                rankedArr.forEach((item, idx) => {
                    if (item.mark !== prevScore) {
                        currentRank = idx + 1;
                        currentDensePos++;
                    }
                    prevScore = item.mark;

                    const percent = maxMark > 0 ? (item.mark / maxMark) * 100 : 0;
                    let grade = '-';
                    let gradePts = 0;
                    if (percent >= 50) {
                        if (percent >= Number(th.aplus || 90)) { grade = 'A+'; gradePts = Number(ptsTable.aplus) || 0; }
                        else if (percent >= Number(th.a || 70)) { grade = 'A'; gradePts = Number(ptsTable.a) || 0; }
                        else if (percent >= Number(th.b || 60)) { grade = 'B'; gradePts = Number(ptsTable.b) || 0; }
                        else { grade = 'C'; gradePts = Number(ptsTable.c) || 0; }
                    }

                    const effectivePos = currentDensePos <= 3 ? currentDensePos : (currentRank <= 3 ? currentRank : 0);
                    let posPts = 0;
                    if (effectivePos === 1) posPts = Number(posTable.p1) || 0;
                    else if (effectivePos === 2) posPts = Number(posTable.p2) || 0;
                    else if (effectivePos === 3) posPts = Number(posTable.p3) || 0;

                    const rankedObj = {
                        mark: item.mark,
                        maxMark,
                        percent,
                        rank: currentRank,
                        densePos: currentDensePos,
                        effectivePos,
                        grade,
                        gradePts,
                        posPts,
                        totalPts: gradePts + posPts
                    };

                    compRankedByPart[cId][item.pId] = rankedObj;
                    const pObj = pMap.get(item.pId);
                    if (comp.is_group && pObj?.team_id && !compRankedByTeam[cId][String(pObj.team_id)]) {
                        compRankedByTeam[cId][String(pObj.team_id)] = rankedObj;
                    }
                });
            });

            // Build all entryRows from participant_competitions + any judged entries not explicitly in assignments
            const entryRows = [];
            const seenPairs = new Set();
            const partSummaryMap = {};

            participants.forEach(p => {
                const enriched = pMap.get(String(p.id));
                partSummaryMap[String(p.id)] = {
                    participant: enriched,
                    entries: []
                };
            });

            const addEntry = (pObj, comp, assignMeta) => {
                const pId = String(pObj.id);
                const cId = String(comp.id);
                const key = `${pId}::${cId}`;
                if (seenPairs.has(key)) return;
                seenPairs.add(key);

                let evalObj = compRankedByPart[cId]?.[pId] || null;
                if (!evalObj && comp.is_group && pObj.team_id) {
                    evalObj = compRankedByTeam[cId]?.[String(pObj.team_id)] || null;
                }

                const compCat = comp.categories || {};
                const isGeneral = !!(comp.is_common === true || compCat.is_general === true || (compCat.name && compCat.name.toLowerCase().trim() === 'general'));
                const compStatus = String(comp.status || 'pending').toLowerCase();
                const isPublished = compStatus === 'published';
                const isPresent = assignMeta ? assignMeta.is_present : null;
                const isExcluded = !!exclusionsMap[pId] && !isGeneral;

                const row = {
                    participantId: pId,
                    uniqueId: pObj.unique_id || 'N/A',
                    name: pObj.name || 'Unknown',
                    teamId: pObj.team_id ? String(pObj.team_id) : '',
                    teamName: pObj.resolvedTeamName,
                    categoryId: pObj.category_id ? String(pObj.category_id) : '',
                    categoryName: pObj.resolvedCatName,
                    className: pObj.resolvedClass || '',
                    dob: pObj.dob || '',
                    isExcluded,
                    compId: cId,
                    compName: comp.name || 'Unnamed Event',
                    compCode: comp.code || '',
                    compCatId: comp.category_id ? String(comp.category_id) : '',
                    compCatName: compCat.name || 'General',
                    isGeneral,
                    isGroup: !!comp.is_group,
                    isLeader: !!(assignMeta && assignMeta.is_leader),
                    stageName: comp.stages?.name || 'TBD',
                    compStatus,
                    isPublished,
                    isPresent,
                    hasRawMarks: !!evalObj,
                    rawEval: evalObj
                };

                entryRows.push(row);
                if (partSummaryMap[pId]) {
                    partSummaryMap[pId].entries.push(row);
                }
            };

            assignments.forEach(a => {
                const pObj = pMap.get(String(a.participant_id));
                const comp = compMap.get(String(a.competition_id));
                if (!pObj || !comp) return;
                addEntry(pObj, comp, a);
            });

            // Include any judged records where participant_competitions link was missing
            Object.entries(compRankedByPart).forEach(([cId, partsObj]) => {
                const comp = compMap.get(cId);
                if (!comp) return;
                Object.keys(partsObj).forEach(pId => {
                    const pObj = pMap.get(pId);
                    if (pObj) addEntry(pObj, comp, null);
                });
            });

            MPR_STATE.entryRows = entryRows;
            MPR_STATE.participantRows = Object.values(partSummaryMap);
            MPR_STATE.loaded = true;

            populateMultiFilterOptions();
            renderMasterPositionReportUI();
        } catch (err) {
            console.error('[MasterReports] Load error:', err);
            if (typeof window.showToast === 'function') {
                window.showToast('Failed to load report data: ' + err.message, 'error');
            }
            if (container) {
                container.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:var(--danger); font-weight:700;">Failed to load data: ${esc(err.message)}</td></tr>`;
            }
        } finally {
            MPR_STATE.loading = false;
        }
    }

    // Helper: evaluate entry against current `includeUnpublished` scope
    function getScopedEval(row) {
        const allowMarks = MPR_STATE.includeUnpublished ? row.hasRawMarks : (row.isPublished && row.hasRawMarks);
        if (!allowMarks || !row.rawEval) {
            return {
                evaluated: false,
                effectivePos: 0,
                rank: null,
                grade: '-',
                mark: null,
                maxMark: Number(row.rawEval?.maxMark || 100),
                totalPts: 0,
                posKey: row.isPresent === false ? 'absent' : 'not_evaluated',
                statusLabel: row.isPresent === false
                    ? 'ABSENT'
                    : (row.compStatus === 'ongoing' ? 'ONGOING' : (row.compStatus === 'completed' ? 'EVALUATING' : 'SCHEDULED'))
            };
        }
        const ev = row.rawEval;
        const posKey = ev.effectivePos === 1 ? 'p1' : (ev.effectivePos === 2 ? 'p2' : (ev.effectivePos === 3 ? 'p3' : 'other_rank'));
        let statusLabel = formatRankLabel(ev.rank, ev.effectivePos);
        if (ev.grade && ev.grade !== '-') statusLabel += ` (${ev.grade})`;
        return {
            evaluated: true,
            effectivePos: ev.effectivePos,
            rank: ev.rank,
            grade: ev.grade,
            mark: ev.mark,
            maxMark: ev.maxMark,
            totalPts: row.isExcluded ? 0 : ev.totalPts,
            posKey,
            statusLabel
        };
    }

    // ---------------------------------------------------------------------
    // MULTI-SELECT DROPDOWN RENDERING & INTERACTIONS
    // ---------------------------------------------------------------------
    function buildMultiDropdownHtml(filterKey, placeholder, items, selectedSet) {
        const count = selectedSet.size;
        const label = count === 0 ? placeholder : `${placeholder.replace(/^All /, '')}: ${count} selected`;
        const optionsHtml = items.length > 0
            ? items.map(it => {
                const checked = selectedSet.has(String(it.id)) ? 'checked' : '';
                return `
                    <label class="mpr-dd-option" data-search="${esc((it.label || '').toLowerCase())}">
                        <input type="checkbox" value="${esc(it.id)}" ${checked} onchange="window.mprToggleFilterItem('${filterKey}', this.value, this.checked)">
                        <span>${esc(it.label)}</span>
                    </label>
                `;
            }).join('')
            : '<div style="padding:0.75rem; color:var(--text-muted); font-size:0.8rem; text-align:center;">No options available</div>';

        return `
            <button type="button" class="mpr-dd-btn ${count > 0 ? 'has-selection' : ''}" onclick="window.mprToggleDropdown('${filterKey}', event)">
                <span class="mpr-dd-text">${esc(label)}</span>
                <i class="fa-solid fa-chevron-down" style="font-size:0.75rem; opacity:0.7;"></i>
            </button>
            <div class="mpr-dd-menu" id="mpr-dd-menu-${filterKey}" onclick="event.stopPropagation()">
                <div class="mpr-dd-search-wrap">
                    <input type="text" placeholder="Search..." oninput="window.mprSearchDropdown('${filterKey}', this.value)">
                </div>
                <div class="mpr-dd-actions">
                    <button type="button" onclick="window.mprSelectAllFilter('${filterKey}')">Select All</button>
                    <button type="button" onclick="window.mprClearFilter('${filterKey}')">Clear (All)</button>
                </div>
                <div class="mpr-dd-list">${optionsHtml}</div>
            </div>
        `;
    }

    function populateMultiFilterOptions() {
        const catHost = document.getElementById('mpr-filter-categories');
        const teamHost = document.getElementById('mpr-filter-teams');
        const compHost = document.getElementById('mpr-filter-comps');
        const classHost = document.getElementById('mpr-filter-classes');
        const statusHost = document.getElementById('mpr-filter-statuses');

        if (catHost) {
            catHost.innerHTML = buildMultiDropdownHtml(
                'categories',
                'All Categories',
                MPR_STATE.categories.map(c => ({ id: c.id, label: c.name })),
                MPR_STATE.selectedCategories
            );
        }
        if (teamHost) {
            teamHost.innerHTML = buildMultiDropdownHtml(
                'teams',
                'All Teams',
                MPR_STATE.teams.map(t => ({ id: t.id, label: t.name })),
                MPR_STATE.selectedTeams
            );
        }
        if (compHost) {
            compHost.innerHTML = buildMultiDropdownHtml(
                'comps',
                'All Competitions',
                MPR_STATE.competitions.map(c => ({ id: c.id, label: `${c.name}${c.categories?.name ? ' (' + c.categories.name + ')' : ''}` })),
                MPR_STATE.selectedComps
            );
        }
        if (classHost) {
            classHost.style.display = MPR_STATE.classes.length > 0 ? 'block' : 'none';
            if (MPR_STATE.classes.length > 0) {
                classHost.innerHTML = buildMultiDropdownHtml(
                    'classes',
                    'All Classes',
                    MPR_STATE.classes.map(cls => ({ id: cls, label: cls })),
                    MPR_STATE.selectedClasses
                );
            }
        }
        if (statusHost) {
            statusHost.innerHTML = buildMultiDropdownHtml(
                'statuses',
                'All Statuses',
                STATUS_OPTIONS,
                MPR_STATE.selectedStatuses
            );
        }
    }

    function getFilterSet(key) {
        if (key === 'categories') return MPR_STATE.selectedCategories;
        if (key === 'teams') return MPR_STATE.selectedTeams;
        if (key === 'comps') return MPR_STATE.selectedComps;
        if (key === 'classes') return MPR_STATE.selectedClasses;
        if (key === 'statuses') return MPR_STATE.selectedStatuses;
        if (key === 'positions') return MPR_STATE.selectedPositions;
        return null;
    }

    window.mprToggleDropdown = function (key, ev) {
        if (ev) ev.stopPropagation();
        const menu = document.getElementById(`mpr-dd-menu-${key}`);
        const wasOpen = menu && menu.classList.contains('open');
        document.querySelectorAll('.mpr-dd-menu.open').forEach(el => el.classList.remove('open'));
        if (menu && !wasOpen) {
            menu.classList.add('open');
        }
    };

    window.mprSearchDropdown = function (key, query) {
        const menu = document.getElementById(`mpr-dd-menu-${key}`);
        if (!menu) return;
        const q = (query || '').toLowerCase().trim();
        menu.querySelectorAll('.mpr-dd-option').forEach(opt => {
            const txt = opt.getAttribute('data-search') || '';
            opt.style.display = !q || txt.includes(q) ? 'flex' : 'none';
        });
    };

    window.mprToggleFilterItem = function (key, val, checked) {
        const set = getFilterSet(key);
        if (!set) return;
        if (checked) set.add(String(val));
        else set.delete(String(val));
        MPR_STATE.page = 1;
        updateDropdownButtonText(key);
        renderMasterPositionReportUI();
    };

    window.mprSelectAllFilter = function (key) {
        const set = getFilterSet(key);
        if (!set) return;
        if (key === 'categories') MPR_STATE.categories.forEach(c => set.add(String(c.id)));
        else if (key === 'teams') MPR_STATE.teams.forEach(t => set.add(String(t.id)));
        else if (key === 'comps') MPR_STATE.competitions.forEach(c => set.add(String(c.id)));
        else if (key === 'classes') MPR_STATE.classes.forEach(c => set.add(String(c)));
        else if (key === 'statuses') STATUS_OPTIONS.forEach(s => set.add(s.key));
        MPR_STATE.page = 1;
        populateMultiFilterOptions();
        document.getElementById(`mpr-dd-menu-${key}`)?.classList.add('open');
        renderMasterPositionReportUI();
    };

    window.mprClearFilter = function (key) {
        const set = getFilterSet(key);
        if (!set) return;
        set.clear();
        MPR_STATE.page = 1;
        populateMultiFilterOptions();
        document.getElementById(`mpr-dd-menu-${key}`)?.classList.add('open');
        renderMasterPositionReportUI();
    };

    function updateDropdownButtonText(key) {
        const hostIdMap = {
            categories: 'mpr-filter-categories',
            teams: 'mpr-filter-teams',
            comps: 'mpr-filter-comps',
            classes: 'mpr-filter-classes',
            statuses: 'mpr-filter-statuses'
        };
        const placeholderMap = {
            categories: 'All Categories',
            teams: 'All Teams',
            comps: 'All Competitions',
            classes: 'All Classes',
            statuses: 'All Statuses'
        };
        const host = document.getElementById(hostIdMap[key]);
        const set = getFilterSet(key);
        if (!host || !set) return;
        const btn = host.querySelector('.mpr-dd-btn');
        const txt = host.querySelector('.mpr-dd-text');
        if (btn && txt) {
            const count = set.size;
            btn.classList.toggle('has-selection', count > 0);
            txt.textContent = count === 0 ? placeholderMap[key] : `${placeholderMap[key].replace(/^All /, '')}: ${count} selected`;
        }
    }

    window.mprTogglePositionChip = function (posKey) {
        if (MPR_STATE.selectedPositions.has(posKey)) {
            MPR_STATE.selectedPositions.delete(posKey);
        } else {
            MPR_STATE.selectedPositions.add(posKey);
        }
        MPR_STATE.page = 1;
        renderMasterPositionReportUI();
    };

    window.mprSetMode = function (mode) {
        MPR_STATE.mode = mode;
        MPR_STATE.page = 1;
        if (mode === 'did_not_get' && MPR_STATE.selectedPositions.size === 0) {
            MPR_STATE.selectedPositions = new Set(['p1', 'p2', 'p3']);
        } else if (mode === 'got_positions' && MPR_STATE.selectedPositions.size === 0) {
            MPR_STATE.selectedPositions = new Set(['p1', 'p2', 'p3']);
        }
        renderMasterPositionReportUI();
    };

    window.mprSetViewType = function (viewType) {
        MPR_STATE.viewType = viewType;
        MPR_STATE.page = 1;
        renderMasterPositionReportUI();
    };

    window.mprOnControlChange = function () {
        MPR_STATE.search = (document.getElementById('mpr-search-input')?.value || '').trim().toLowerCase();
        MPR_STATE.compType = document.getElementById('mpr-comp-type')?.value || 'all';
        MPR_STATE.participationScope = document.getElementById('mpr-part-scope')?.value || 'all';
        MPR_STATE.includeUnpublished = !!document.getElementById('mpr-include-unpublished')?.checked;
        MPR_STATE.pageSize = parseInt(document.getElementById('mpr-page-size')?.value || '25', 10);
        MPR_STATE.page = 1;
        renderMasterPositionReportUI();
    };

    window.mprResetAllFilters = function () {
        MPR_STATE.selectedCategories.clear();
        MPR_STATE.selectedTeams.clear();
        MPR_STATE.selectedComps.clear();
        MPR_STATE.selectedClasses.clear();
        MPR_STATE.selectedStatuses.clear();
        MPR_STATE.selectedPositions = new Set(['p1', 'p2', 'p3']);
        MPR_STATE.search = '';
        MPR_STATE.compType = 'all';
        MPR_STATE.participationScope = 'all';
        MPR_STATE.includeUnpublished = false;
        MPR_STATE.page = 1;
        const sEl = document.getElementById('mpr-search-input'); if (sEl) sEl.value = '';
        const ctEl = document.getElementById('mpr-comp-type'); if (ctEl) ctEl.value = 'all';
        const psEl = document.getElementById('mpr-part-scope'); if (psEl) psEl.value = 'all';
        const unEl = document.getElementById('mpr-include-unpublished'); if (unEl) unEl.checked = false;
        populateMultiFilterOptions();
        renderMasterPositionReportUI();
    };

    // ---------------------------------------------------------------------
    // FILTERING ENGINE
    // ---------------------------------------------------------------------
    function matchesPositionSelection(ev, posSet) {
        if (!ev || !ev.evaluated) return false;
        if (posSet.has('p1') && ev.effectivePos === 1) return true;
        if (posSet.has('p2') && ev.effectivePos === 2) return true;
        if (posSet.has('p3') && ev.effectivePos === 3) return true;
        if (posSet.has('graded') && ev.grade && ev.grade !== '-') return true;
        return false;
    }

    function computeFilteredReportData() {
        const useCatFilter = MPR_STATE.selectedCategories.size > 0;
        const useTeamFilter = MPR_STATE.selectedTeams.size > 0;
        const useCompFilter = MPR_STATE.selectedComps.size > 0;
        const useClassFilter = MPR_STATE.selectedClasses.size > 0;
        const useStatusFilter = MPR_STATE.selectedStatuses.size > 0;
        const posSet = MPR_STATE.selectedPositions;
        const q = MPR_STATE.search;

        const baseEntryMatchesStatic = (row) => {
            if (useTeamFilter && !MPR_STATE.selectedTeams.has(row.teamId)) return false;
            if (useClassFilter && !MPR_STATE.selectedClasses.has(row.className)) return false;
            if (useCompFilter && !MPR_STATE.selectedComps.has(row.compId)) return false;
            if (useCatFilter && !MPR_STATE.selectedCategories.has(row.categoryId) && !MPR_STATE.selectedCategories.has(row.compCatId)) return false;
            if (MPR_STATE.compType === 'solo' && row.isGroup) return false;
            if (MPR_STATE.compType === 'group' && !row.isGroup) return false;
            return true;
        };

        const participantMatchesStatic = (p) => {
            if (useTeamFilter && !MPR_STATE.selectedTeams.has(String(p.team_id || ''))) return false;
            if (useCatFilter && !MPR_STATE.selectedCategories.has(String(p.category_id || ''))) return false;
            if (useClassFilter && !MPR_STATE.selectedClasses.has(p.resolvedClass || '')) return false;
            return true;
        };

        if (MPR_STATE.viewType === 'entry') {
            const rows = [];
            MPR_STATE.entryRows.forEach(row => {
                if (!baseEntryMatchesStatic(row)) return;
                const ev = getScopedEval(row);

                if (MPR_STATE.participationScope === 'evaluated' && !ev.evaluated) return;

                if (q) {
                    const hay = `${row.name} ${row.uniqueId} ${row.teamName} ${row.categoryName} ${row.compName}`.toLowerCase();
                    if (!hay.includes(q)) return;
                }

                if (MPR_STATE.mode === 'did_not_get') {
                    if (matchesPositionSelection(ev, posSet)) return;
                } else if (MPR_STATE.mode === 'got_positions') {
                    if (!matchesPositionSelection(ev, posSet)) return;
                } else if (MPR_STATE.mode === 'all_status' && useStatusFilter) {
                    const ok = (
                        (MPR_STATE.selectedStatuses.has('winner') && ev.effectivePos >= 1 && ev.effectivePos <= 3) ||
                        (MPR_STATE.selectedStatuses.has('graded_no_podium') && ev.evaluated && ev.effectivePos === 0 && ev.grade !== '-') ||
                        (MPR_STATE.selectedStatuses.has('no_position') && ev.evaluated && ev.effectivePos === 0) ||
                        (MPR_STATE.selectedStatuses.has('awaiting') && !ev.evaluated && row.isPresent !== false) ||
                        (MPR_STATE.selectedStatuses.has('absent') && row.isPresent === false) ||
                        (MPR_STATE.selectedStatuses.has('excluded') && row.isExcluded)
                    );
                    if (!ok) return;
                }

                rows.push({ ...row, scopedEval: ev });
            });

            rows.sort((a, b) => {
                const pa = a.scopedEval.effectivePos || 99;
                const pb = b.scopedEval.effectivePos || 99;
                if (pa !== pb) return pa - pb;
                return (a.name || '').localeCompare(b.name || '');
            });

            return {
                rows,
                summary: buildSummaryFromEntries(rows)
            };
        }

        // PARTICIPANT SUMMARY VIEW
        const rows = [];
        MPR_STATE.participantRows.forEach(item => {
            const p = item.participant;

            // Filter relevant entries by comp filter & compType first
            const relevantEntries = item.entries.filter(row => {
                if (useCompFilter && !MPR_STATE.selectedComps.has(row.compId)) return false;
                if (MPR_STATE.compType === 'solo' && row.isGroup) return false;
                if (MPR_STATE.compType === 'group' && !row.isGroup) return false;
                return true;
            });

            // Static participant filter: if Comp Filter is active, require at least one matching competition entry
            if (useCompFilter && relevantEntries.length === 0) return;
            if (!participantMatchesStatic(p)) {
                // Allow category filter to match if participant competed in that category when no direct participant category match
                if (useCatFilter) {
                    const hasMatchingCompCat = relevantEntries.some(e => MPR_STATE.selectedCategories.has(e.compCatId));
                    if (!hasMatchingCompCat || (useTeamFilter && !MPR_STATE.selectedTeams.has(String(p.team_id || ''))) || (useClassFilter && !MPR_STATE.selectedClasses.has(p.resolvedClass || ''))) {
                        return;
                    }
                } else {
                    return;
                }
            }

            const evaluatedEntries = [];
            let p1 = 0, p2 = 0, p3 = 0, graded = 0, absentCount = 0, totalPts = 0, matchedAnyCheckedPos = false;
            const compBadges = [];

            relevantEntries.forEach(row => {
                const ev = getScopedEval(row);
                if (ev.evaluated) {
                    evaluatedEntries.push({ row, ev });
                    if (ev.effectivePos === 1) p1++;
                    else if (ev.effectivePos === 2) p2++;
                    else if (ev.effectivePos === 3) p3++;
                    if (ev.grade && ev.grade !== '-') graded++;
                    totalPts += ev.totalPts;
                } else if (row.isPresent === false) {
                    absentCount++;
                }
                if (matchesPositionSelection(ev, posSet)) {
                    matchedAnyCheckedPos = true;
                }
                compBadges.push({
                    compName: row.compName,
                    isGroup: row.isGroup,
                    ev
                });
            });

            const enrolledCount = relevantEntries.length;
            const evaluatedCount = evaluatedEntries.length;

            if (MPR_STATE.participationScope === 'enrolled' && enrolledCount === 0) return;
            if (MPR_STATE.participationScope === 'evaluated' && evaluatedCount === 0) return;
            if (MPR_STATE.participationScope === 'zero' && enrolledCount > 0) return;

            // Search query
            if (q) {
                const hay = `${p.name} ${p.unique_id} ${p.resolvedTeamName} ${p.resolvedCatName} ${p.resolvedClass} ${relevantEntries.map(e => e.compName).join(' ')}`.toLowerCase();
                if (!hay.includes(q)) return;
            }

            let overallStatusKey = 'no_position';
            let overallStatusText = 'Participated (No Top 3)';
            if (enrolledCount === 0) {
                overallStatusKey = 'zero';
                overallStatusText = 'Zero Enrollments';
            } else if (p1 > 0 || p2 > 0 || p3 > 0) {
                overallStatusKey = 'winner';
                const parts = [];
                if (p1 > 0) parts.push(`${p1}x 1st`);
                if (p2 > 0) parts.push(`${p2}x 2nd`);
                if (p3 > 0) parts.push(`${p3}x 3rd`);
                overallStatusText = `Winner (${parts.join(', ')})`;
            } else if (evaluatedCount > 0 && graded > 0) {
                overallStatusKey = 'graded_no_podium';
                overallStatusText = 'Graded (No Top 3)';
            } else if (evaluatedCount > 0) {
                overallStatusKey = 'no_position';
                overallStatusText = 'Evaluated (No Position)';
            } else if (absentCount === enrolledCount) {
                overallStatusKey = 'absent';
                overallStatusText = 'Absent';
            } else {
                overallStatusKey = 'awaiting';
                overallStatusText = 'Awaiting Results';
            }

            const isExcluded = !!relevantEntries.some(e => e.isExcluded);

            if (MPR_STATE.mode === 'did_not_get') {
                if (matchedAnyCheckedPos) return;
            } else if (MPR_STATE.mode === 'got_positions') {
                if (!matchedAnyCheckedPos) return;
            } else if (MPR_STATE.mode === 'all_status' && useStatusFilter) {
                const ok = MPR_STATE.selectedStatuses.has(overallStatusKey)
                    || (MPR_STATE.selectedStatuses.has('absent') && absentCount > 0)
                    || (MPR_STATE.selectedStatuses.has('excluded') && isExcluded);
                if (!ok) return;
            }

            rows.push({
                participantId: String(p.id),
                uniqueId: p.unique_id || 'N/A',
                name: p.name || 'Unknown',
                teamId: String(p.team_id || ''),
                teamName: p.resolvedTeamName,
                categoryId: String(p.category_id || ''),
                categoryName: p.resolvedCatName,
                className: p.resolvedClass || '',
                dob: p.dob || '',
                enrolledCount,
                evaluatedCount,
                p1,
                p2,
                p3,
                graded,
                totalPts,
                isExcluded,
                overallStatusKey,
                overallStatusText,
                compBadges
            });
        });

        rows.sort((a, b) => {
            if (MPR_STATE.mode === 'got_positions') {
                if (b.p1 !== a.p1) return b.p1 - a.p1;
                if (b.p2 !== a.p2) return b.p2 - a.p2;
                if (b.p3 !== a.p3) return b.p3 - a.p3;
                if (b.totalPts !== a.totalPts) return b.totalPts - a.totalPts;
            }
            return (a.name || '').localeCompare(b.name || '');
        });

        return {
            rows,
            summary: buildSummaryFromParticipants(rows)
        };
    }

    function buildSummaryFromParticipants(rows) {
        const teamSet = new Set();
        let totalEntries = 0, p1 = 0, p2 = 0, p3 = 0, noPosCount = 0, totalPoints = 0;
        rows.forEach(r => {
            if (r.teamName) teamSet.add(r.teamName);
            totalEntries += r.enrolledCount;
            p1 += r.p1;
            p2 += r.p2;
            p3 += r.p3;
            if (r.p1 === 0 && r.p2 === 0 && r.p3 === 0) noPosCount++;
            totalPoints += r.totalPts;
        });
        return {
            participantCount: rows.length,
            entryCount: totalEntries,
            teamCount: teamSet.size,
            p1,
            p2,
            p3,
            noPosCount,
            totalPoints
        };
    }

    function buildSummaryFromEntries(rows) {
        const partSet = new Set();
        const teamSet = new Set();
        let p1 = 0, p2 = 0, p3 = 0, noPosCount = 0, totalPoints = 0;
        rows.forEach(r => {
            partSet.add(r.participantId);
            if (r.teamName) teamSet.add(r.teamName);
            const pos = r.scopedEval.effectivePos;
            if (pos === 1) p1++;
            else if (pos === 2) p2++;
            else if (pos === 3) p3++;
            else noPosCount++;
            totalPoints += r.scopedEval.totalPts || 0;
        });
        return {
            participantCount: partSet.size,
            entryCount: rows.length,
            teamCount: teamSet.size,
            p1,
            p2,
            p3,
            noPosCount,
            totalPoints
        };
    }

    function buildActiveFilterDescription() {
        const modeLabels = {
            did_not_get: "Participants Who Didn't Get Selected Position(s)",
            got_positions: 'Participants Who Got Selected Position(s)',
            all_status: 'Complete Participant Status Report'
        };
        const posNames = [];
        POSITION_OPTIONS.forEach(po => {
            if (MPR_STATE.selectedPositions.has(po.key)) posNames.push(po.label);
        });
        const catNames = MPR_STATE.selectedCategories.size > 0
            ? MPR_STATE.categories.filter(c => MPR_STATE.selectedCategories.has(String(c.id))).map(c => c.name).join(', ')
            : 'All Categories';
        const teamNames = MPR_STATE.selectedTeams.size > 0
            ? MPR_STATE.teams.filter(t => MPR_STATE.selectedTeams.has(String(t.id))).map(t => t.name).join(', ')
            : 'All Teams';
        const compNames = MPR_STATE.selectedComps.size > 0
            ? `${MPR_STATE.selectedComps.size} Competition(s)`
            : 'All Competitions';

        const parts = [modeLabels[MPR_STATE.mode] || 'Report'];
        if (MPR_STATE.mode !== 'all_status') {
            parts.push(`Positions: ${posNames.length > 0 ? posNames.join(', ') : 'None Selected'}`);
        } else if (MPR_STATE.selectedStatuses.size > 0) {
            parts.push(`Statuses: ${Array.from(MPR_STATE.selectedStatuses).join(', ')}`);
        }
        parts.push(`Categories: ${catNames}`);
        parts.push(`Teams: ${teamNames}`);
        if (MPR_STATE.selectedComps.size > 0) parts.push(`Events: ${compNames}`);
        if (MPR_STATE.compType !== 'all') parts.push(`Type: ${MPR_STATE.compType.toUpperCase()}`);
        if (MPR_STATE.participationScope !== 'all') parts.push(`Scope: ${MPR_STATE.participationScope.toUpperCase()}`);
        parts.push(MPR_STATE.includeUnpublished ? 'Marks: Including Evaluating' : 'Marks: Published Only');

        return parts.join(' | ');
    }

    // ---------------------------------------------------------------------
    // UI RENDERER
    // ---------------------------------------------------------------------
    function renderMasterPositionReportUI() {
        // Update Mode Tabs
        document.querySelectorAll('.mpr-mode-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-mode') === MPR_STATE.mode);
        });
        document.querySelectorAll('.mpr-view-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-view') === MPR_STATE.viewType);
        });

        // Show/hide position chips vs status multi-select
        const posBar = document.getElementById('mpr-position-chips-bar');
        const statusWrap = document.getElementById('mpr-filter-statuses');
        if (posBar) posBar.style.display = MPR_STATE.mode === 'all_status' ? 'none' : 'flex';
        if (statusWrap) statusWrap.style.display = MPR_STATE.mode === 'all_status' ? 'block' : 'none';

        const posHint = document.getElementById('mpr-position-hint');
        if (posHint) {
            posHint.textContent = MPR_STATE.mode === 'did_not_get'
                ? "Exclude anyone who won ANY checked position(s):"
                : "Include anyone who won ANY checked position(s):";
        }

        // Render position toggle chips
        const chipsHost = document.getElementById('mpr-position-chips');
        if (chipsHost) {
            chipsHost.innerHTML = POSITION_OPTIONS.map(opt => {
                const active = MPR_STATE.selectedPositions.has(opt.key);
                return `
                    <button type="button" class="mpr-pos-chip ${active ? 'active' : ''}" onclick="window.mprTogglePositionChip('${opt.key}')">
                        <i class="fa-solid ${active ? 'fa-square-check' : 'fa-square'}"></i>
                        <span>${esc(opt.label)}</span>
                    </button>
                `;
            }).join('');
        }

        const { rows, summary } = computeFilteredReportData();
        MPR_STATE.lastFilteredRows = rows;
        MPR_STATE.lastSummary = summary;

        // Update KPI strip
        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
        setTxt('mpr-kpi-participants', summary.participantCount);
        setTxt('mpr-kpi-entries', summary.entryCount);
        setTxt('mpr-kpi-teams', summary.teamCount);
        setTxt('mpr-kpi-p1', summary.p1);
        setTxt('mpr-kpi-p2', summary.p2);
        setTxt('mpr-kpi-p3', summary.p3);
        setTxt('mpr-kpi-nopos', summary.noPosCount);
        setTxt('mpr-kpi-points', summary.totalPoints);

        const bannerEl = document.getElementById('mpr-active-filter-summary');
        if (bannerEl) bannerEl.textContent = buildActiveFilterDescription();

        // Render Table Headers & Paginated Rows
        const thead = document.getElementById('mpr-preview-thead');
        const tbody = document.getElementById('mpr-preview-tbody');
        const pagEl = document.getElementById('mpr-pagination');
        if (!thead || !tbody) return;

        if (MPR_STATE.viewType === 'participant') {
            thead.innerHTML = `
                <tr>
                    <th style="width:45px; text-align:center;">#</th>
                    <th>UNIQUE ID</th>
                    <th>PARTICIPANT</th>
                    <th>TEAM</th>
                    <th>CATEGORY</th>
                    <th style="text-align:center;">EVENTS</th>
                    <th>COMPETITIONS &amp; POSITIONS</th>
                    <th>OVERALL STATUS</th>
                    <th style="text-align:right;">POINTS</th>
                </tr>
            `;
        } else {
            thead.innerHTML = `
                <tr>
                    <th style="width:45px; text-align:center;">#</th>
                    <th>UNIQUE ID</th>
                    <th>PARTICIPANT</th>
                    <th>TEAM</th>
                    <th>CATEGORY</th>
                    <th>COMPETITION</th>
                    <th style="text-align:center;">SCORE</th>
                    <th>POSITION &amp; GRADE</th>
                    <th style="text-align:right;">PTS</th>
                </tr>
            `;
        }

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:3rem 1rem; color:var(--text-muted); font-weight:600;"><i class="fa-solid fa-filter-circle-xmark" style="font-size:1.8rem; display:block; margin-bottom:0.5rem; opacity:0.5;"></i> No records match your selected multi-choice filters.</td></tr>`;
            if (pagEl) pagEl.innerHTML = '<span style="font-size:0.85rem; color:var(--text-muted); font-weight:600;">Showing 0 records</span>';
            return;
        }

        const totalPages = MPR_STATE.pageSize === 0 ? 1 : Math.max(1, Math.ceil(rows.length / MPR_STATE.pageSize));
        if (MPR_STATE.page > totalPages) MPR_STATE.page = totalPages;
        const startIdx = MPR_STATE.pageSize === 0 ? 0 : (MPR_STATE.page - 1) * MPR_STATE.pageSize;
        const pageRows = MPR_STATE.pageSize === 0 ? rows : rows.slice(startIdx, startIdx + MPR_STATE.pageSize);

        if (MPR_STATE.viewType === 'participant') {
            tbody.innerHTML = pageRows.map((r, i) => {
                const compsHtml = r.compBadges.length > 0
                    ? r.compBadges.slice(0, 6).map(cb => {
                        const ev = cb.ev;
                        let tagCls = 'mpr-chip-muted';
                        let suffix = ev.statusLabel;
                        if (ev.effectivePos === 1) tagCls = 'mpr-chip-gold';
                        else if (ev.effectivePos === 2) tagCls = 'mpr-chip-silver';
                        else if (ev.effectivePos === 3) tagCls = 'mpr-chip-bronze';
                        else if (ev.evaluated && ev.grade !== '-') tagCls = 'mpr-chip-indigo';
                        return `<span class="mpr-comp-chip ${tagCls}">${esc(cb.compName)}${cb.isGroup ? ' (G)' : ''}: <strong>${esc(suffix)}</strong></span>`;
                    }).join('') + (r.compBadges.length > 6 ? `<span class="mpr-comp-chip mpr-chip-muted">+${r.compBadges.length - 6} more</span>` : '')
                    : '<span style="color:var(--text-muted); font-size:0.8rem;">No competitions assigned</span>';

                let statusBadge = `<span class="mpr-pill mpr-pill-muted">${esc(r.overallStatusText)}</span>`;
                if (r.overallStatusKey === 'winner') statusBadge = `<span class="mpr-pill mpr-pill-gold">${esc(r.overallStatusText)}</span>`;
                else if (r.overallStatusKey === 'graded_no_podium') statusBadge = `<span class="mpr-pill mpr-pill-indigo">${esc(r.overallStatusText)}</span>`;
                else if (r.overallStatusKey === 'zero') statusBadge = `<span class="mpr-pill mpr-pill-danger">${esc(r.overallStatusText)}</span>`;
                else if (r.overallStatusKey === 'awaiting') statusBadge = `<span class="mpr-pill mpr-pill-blue">${esc(r.overallStatusText)}</span>`;

                return `
                    <tr>
                        <td style="text-align:center; font-weight:700; color:var(--text-muted);">${startIdx + i + 1}</td>
                        <td style="font-family:monospace; font-weight:700; color:var(--primary);">${esc(r.uniqueId)}</td>
                        <td style="font-weight:700; color:var(--text-main);">${esc(r.name)}${r.className ? `<div style="font-size:0.74rem; color:var(--text-muted); font-weight:600;">Class: ${esc(r.className)}</div>` : ''}</td>
                        <td style="font-weight:600;">${esc(r.teamName)}</td>
                        <td><span class="mpr-pill mpr-pill-muted">${esc(r.categoryName)}</span></td>
                        <td style="text-align:center; font-weight:700;">${r.enrolledCount}</td>
                        <td><div style="display:flex; flex-wrap:wrap; gap:4px; max-width:340px;">${compsHtml}</div></td>
                        <td>${statusBadge}</td>
                        <td style="text-align:right; font-weight:800; color:#4F46E5;">${r.totalPts}</td>
                    </tr>
                `;
            }).join('');
        } else {
            tbody.innerHTML = pageRows.map((r, i) => {
                const ev = r.scopedEval;
                const scoreStr = ev.evaluated ? `${ev.mark.toFixed(2)} / ${ev.maxMark}` : '-';
                const gradeBadge = (ev.evaluated && ev.grade !== '-') ? `<span class="mpr-pill mpr-pill-indigo">GR ${esc(ev.grade)}</span>` : '';
                const posBadge = ev.evaluated ? getPosBadgeHtml(ev.effectivePos, ev.rank) : `<span class="mpr-pill mpr-pill-blue">${esc(ev.statusLabel)}</span>`;
                return `
                    <tr>
                        <td style="text-align:center; font-weight:700; color:var(--text-muted);">${startIdx + i + 1}</td>
                        <td style="font-family:monospace; font-weight:700; color:var(--primary);">${esc(r.uniqueId)}</td>
                        <td style="font-weight:700; color:var(--text-main);">${esc(r.name)}</td>
                        <td style="font-weight:600;">${esc(r.teamName)}</td>
                        <td><span class="mpr-pill mpr-pill-muted">${esc(r.categoryName)}</span></td>
                        <td style="font-weight:600;">${esc(r.compName)} ${r.isGroup ? '<span class="mpr-pill mpr-pill-indigo" style="font-size:0.65rem;">GROUP</span>' : ''}</td>
                        <td style="text-align:center; font-weight:600;">${esc(scoreStr)}</td>
                        <td><div style="display:flex; gap:4px; flex-wrap:wrap; align-items:center;">${posBadge} ${gradeBadge}</div></td>
                        <td style="text-align:right; font-weight:800; color:#4F46E5;">${ev.totalPts}</td>
                    </tr>
                `;
            }).join('');
        }

        if (pagEl) {
            const endIdx = Math.min(startIdx + pageRows.length, rows.length);
            pagEl.innerHTML = `
                <span style="font-size:0.85rem; font-weight:600; color:var(--text-muted);">Showing ${startIdx + 1}–${endIdx} of ${rows.length} records</span>
                <div style="display:flex; gap:0.5rem; align-items:center;">
                    <button type="button" class="btn btn-outline" style="padding:0.4rem 0.75rem; font-size:0.8rem;" ${MPR_STATE.page <= 1 ? 'disabled' : ''} onclick="window.mprGoPage(${MPR_STATE.page - 1})">Prev</button>
                    <span style="font-size:0.82rem; font-weight:700;">Page ${MPR_STATE.page} / ${totalPages}</span>
                    <button type="button" class="btn btn-outline" style="padding:0.4rem 0.75rem; font-size:0.8rem;" ${MPR_STATE.page >= totalPages ? 'disabled' : ''} onclick="window.mprGoPage(${MPR_STATE.page + 1})">Next</button>
                </div>
            `;
        }
    }

    window.mprGoPage = function (p) {
        MPR_STATE.page = Math.max(1, p);
        renderMasterPositionReportUI();
    };

    // ---------------------------------------------------------------------
    // CSV EXPORT
    // ---------------------------------------------------------------------
    window.exportMasterPositionReportCSV = function () {
        const rows = MPR_STATE.lastFilteredRows || [];
        if (rows.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('No records to export', 'error');
            return;
        }

        const modeNameMap = {
            did_not_get: 'Without_Selected_Positions',
            got_positions: 'Selected_Position_Winners',
            all_status: 'All_Participant_Status'
        };
        const baseName = modeNameMap[MPR_STATE.mode] || 'Participant_Report';

        const csvRows = MPR_STATE.viewType === 'participant'
            ? rows.map((r, idx) => ({
                '#': String(idx + 1),
                'UNIQUE ID': String(r.uniqueId),
                'PARTICIPANT NAME': String(r.name),
                'TEAM': String(r.teamName),
                'CATEGORY': String(r.categoryName),
                'CLASS': String(r.className || '-'),
                'EVENTS ENROLLED': String(r.enrolledCount),
                'EVENTS EVALUATED': String(r.evaluatedCount),
                '1ST PLACES': String(r.p1),
                '2ND PLACES': String(r.p2),
                '3RD PLACES': String(r.p3),
                'GRADES WON': String(r.graded),
                'COMPETITIONS & STATUS': r.compBadges.map(cb => `${cb.compName}: ${cb.ev.statusLabel}`).join(' | ') || 'None',
                'OVERALL STATUS': String(r.overallStatusText),
                'TOTAL POINTS': String(r.totalPts)
            }))
            : rows.map((r, idx) => {
                const ev = r.scopedEval;
                return {
                    '#': String(idx + 1),
                    'UNIQUE ID': String(r.uniqueId),
                    'PARTICIPANT NAME': String(r.name),
                    'TEAM': String(r.teamName),
                    'CATEGORY': String(r.categoryName),
                    'CLASS': String(r.className || '-'),
                    'COMPETITION': String(r.compName),
                    'COMP CATEGORY': String(r.compCatName),
                    'TYPE': r.isGroup ? 'GROUP' : 'SOLO',
                    'STAGE': String(r.stageName),
                    'COMP STATUS': String(r.compStatus).toUpperCase(),
                    'SCORE': ev.evaluated ? `${ev.mark.toFixed(2)} / ${ev.maxMark}` : '-',
                    'POSITION / RANK': ev.evaluated ? formatRankLabel(ev.rank, ev.effectivePos) : String(ev.statusLabel),
                    'GRADE': String(ev.grade || '-'),
                    'POINTS': String(ev.totalPts || 0)
                };
            });

        const title = buildActiveFilterDescription();
        if (typeof window.festosExportCSV === 'function') {
            window.festosExportCSV(baseName, csvRows, title);
        } else if (typeof Papa !== 'undefined') {
            const blob = new Blob([Papa.unparse(csvRows)], { type: 'text/csv;charset=utf-8;' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `${baseName}.csv`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
        if (typeof window.showToast === 'function') window.showToast('CSV Report Downloaded!', 'success');
    };

    // ---------------------------------------------------------------------
    // PRINTABLE / PDF REPORT BUILDER + PREVIEW MODAL
    // ---------------------------------------------------------------------
    function buildMasterReportDocumentHtml(forPrintPreview = false) {
        const rows = MPR_STATE.lastFilteredRows || [];
        const s = MPR_STATE.lastSummary || buildSummaryFromParticipants([]);
        const activeFid = getActiveFid();
        const modeTitleMap = {
            did_not_get: "PARTICIPANTS WITHOUT SELECTED POSITION(S)",
            got_positions: 'POSITION WINNERS REPORT',
            all_status: 'COMPLETE PARTICIPANT STATUS REPORT'
        };
        const title = modeTitleMap[MPR_STATE.mode] || 'PARTICIPANT POSITION & STATUS REPORT';
        const filterSummary = buildActiveFilterDescription();

        const makeHeader = (pageIdx, totalPages) => (typeof window.festosGetPDFHeaderHTML === 'function')
            ? window.festosGetPDFHeaderHTML(title, activeFid, {
                badge: `${s.participantCount} PARTICIPANTS`,
                subtitle: filterSummary
            })
            : `<div style="border-bottom:2px solid #0F172A; padding-bottom:10px; margin-bottom:14px;"><h2 style="margin:0; font-size:18px;">${esc(title)}</h2><div style="font-size:11px; color:#475569; margin-top:4px;">${esc(filterSummary)}</div></div>`;

        const makeFooter = (pageIdx, totalPages) => (typeof window.festosGetPDFFooterHTML === 'function')
            ? window.festosGetPDFFooterHTML(pageIdx, totalPages, `${title} (${rows.length} rows)`)
            : `<div style="margin-top:16px; font-size:10px; color:#64748B; text-align:right;">Page ${pageIdx} of ${totalPages} • FestOS Official Report</div>`;

        const kpiBlock = `
            <div style="display:grid; grid-template-columns:repeat(6, 1fr); gap:8px; margin-bottom:14px;">
                <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#64748B; text-transform:uppercase;">Participants</div>
                    <div style="font-size:16px; font-weight:900; color:#0F172A;">${s.participantCount}</div>
                </div>
                <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#64748B; text-transform:uppercase;">Entries</div>
                    <div style="font-size:16px; font-weight:900; color:#2563EB;">${s.entryCount}</div>
                </div>
                <div style="background:#FFFBEB; border:1px solid #FCD34D; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#92400E; text-transform:uppercase;">1st Place</div>
                    <div style="font-size:16px; font-weight:900; color:#B45309;">${s.p1}</div>
                </div>
                <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#475569; text-transform:uppercase;">2nd Place</div>
                    <div style="font-size:16px; font-weight:900; color:#334155;">${s.p2}</div>
                </div>
                <div style="background:#FFF7ED; border:1px solid #FDBA74; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#9A3412; text-transform:uppercase;">3rd Place</div>
                    <div style="font-size:16px; font-weight:900; color:#C2410C;">${s.p3}</div>
                </div>
                <div style="background:#EEF2FF; border:1px solid #C7D2FE; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#3730A3; text-transform:uppercase;">Total Points</div>
                    <div style="font-size:16px; font-weight:900; color:#4338CA;">${s.totalPoints}</div>
                </div>
            </div>
        `;

        const renderTableHeader = () => MPR_STATE.viewType === 'participant'
            ? `<tr style="background:#0F172A; color:white; font-size:9px; text-transform:uppercase;">
                <th style="padding:7px 5px; text-align:center; width:30px;">#</th>
                <th style="padding:7px 6px; width:82px;">ID</th>
                <th style="padding:7px 8px;">PARTICIPANT</th>
                <th style="padding:7px 8px; width:105px;">TEAM</th>
                <th style="padding:7px 6px; width:85px;">CATEGORY</th>
                <th style="padding:7px 5px; text-align:center; width:48px;">EVTS</th>
                <th style="padding:7px 8px;">COMPETITIONS &amp; POSITIONS</th>
                <th style="padding:7px 8px; width:125px;">STATUS</th>
                <th style="padding:7px 6px; text-align:right; width:50px;">PTS</th>
               </tr>`
            : `<tr style="background:#0F172A; color:white; font-size:9px; text-transform:uppercase;">
                <th style="padding:7px 5px; text-align:center; width:30px;">#</th>
                <th style="padding:7px 6px; width:82px;">ID</th>
                <th style="padding:7px 8px;">PARTICIPANT</th>
                <th style="padding:7px 8px; width:105px;">TEAM</th>
                <th style="padding:7px 6px; width:80px;">CATEGORY</th>
                <th style="padding:7px 8px;">COMPETITION</th>
                <th style="padding:7px 6px; text-align:center; width:72px;">SCORE</th>
                <th style="padding:7px 8px; width:115px;">POSITION</th>
                <th style="padding:7px 6px; text-align:center; width:45px;">GR</th>
                <th style="padding:7px 6px; text-align:right; width:45px;">PTS</th>
               </tr>`;

        const renderRowHtml = (r, globalIdx) => {
            const bg = globalIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
            if (MPR_STATE.viewType === 'participant') {
                const compsTxt = r.compBadges.length > 0
                    ? r.compBadges.map(cb => `${cb.compName}${cb.isGroup ? ' (G)' : ''}: ${cb.ev.statusLabel}`).join(' | ')
                    : 'No Competitions Assigned';
                return `
                    <tr style="page-break-inside:avoid; break-inside:avoid;">
                        <td style="padding:6px 5px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${globalIdx + 1}</td>
                        <td style="padding:6px; border-bottom:1px solid #E2E8F0; font-family:monospace; font-weight:700; color:#4F46E5; background:${bg};">${esc(r.uniqueId)}</td>
                        <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; color:#0F172A; background:${bg};">${esc(r.name)}${r.className ? ` <span style="font-size:9px; color:#64748B;">(${esc(r.className)})</span>` : ''}</td>
                        <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; background:${bg};">${esc(r.teamName)}</td>
                        <td style="padding:6px; border-bottom:1px solid #E2E8F0; background:${bg};">${esc(r.categoryName)}</td>
                        <td style="padding:6px 5px; border-bottom:1px solid #E2E8F0; text-align:center; font-weight:700; background:${bg};">${r.enrolledCount}</td>
                        <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-size:9.5px; color:#334155; background:${bg};">${esc(compsTxt)}</td>
                        <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; color:#0F172A; background:${bg};">${esc(r.overallStatusText)}</td>
                        <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:right; font-weight:800; color:#4F46E5; background:${bg};">${r.totalPts}</td>
                    </tr>
                `;
            }
            const ev = r.scopedEval;
            return `
                <tr style="page-break-inside:avoid; break-inside:avoid;">
                    <td style="padding:6px 5px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${globalIdx + 1}</td>
                    <td style="padding:6px; border-bottom:1px solid #E2E8F0; font-family:monospace; font-weight:700; color:#4F46E5; background:${bg};">${esc(r.uniqueId)}</td>
                    <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; color:#0F172A; background:${bg};">${esc(r.name)}</td>
                    <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; background:${bg};">${esc(r.teamName)}</td>
                    <td style="padding:6px; border-bottom:1px solid #E2E8F0; background:${bg};">${esc(r.categoryName)}</td>
                    <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:600; background:${bg};">${esc(r.compName)}${r.isGroup ? ' (Group)' : ''}</td>
                    <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${ev.evaluated ? `${ev.mark.toFixed(2)}/${ev.maxMark}` : '-'}</td>
                    <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; background:${bg};">${ev.evaluated ? esc(formatRankLabel(ev.rank, ev.effectivePos)) : esc(ev.statusLabel)}</td>
                    <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:center; font-weight:700; background:${bg};">${esc(ev.grade || '-')}</td>
                    <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:right; font-weight:800; color:#4F46E5; background:${bg};">${ev.totalPts || 0}</td>
                </tr>
            `;
        };

        // Preview modal renders a single continuous clean sheet; PDF generator chunks rows cleanly per landscape A4 page
        const rowsPerPage = forPrintPreview ? Math.max(rows.length, 1) : 22;
        const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));
        let fullHtml = '';

        for (let p = 0; p < totalPages; p++) {
            const slice = rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
            const isLast = p === totalPages - 1;
            const rowsHtml = slice.length > 0
                ? slice.map((r, idx) => renderRowHtml(r, p * rowsPerPage + idx)).join('')
                : '<tr><td colspan="10" style="text-align:center; padding:24px; color:#64748B;">No records matched current filters.</td></tr>';

            fullHtml += `
                <div class="pdf-page" style="padding:20px 24px; width:100%; box-sizing:border-box; background:white; font-family:Inter, sans-serif;">
                    ${makeHeader(p + 1, totalPages)}
                    ${p === 0 ? kpiBlock : ''}
                    <table style="width:100%; border-collapse:collapse; border:1px solid #CBD5E1; font-size:10px; color:#334155;">
                        <thead>${renderTableHeader()}</thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                    ${makeFooter(p + 1, totalPages)}
                </div>
                ${isLast ? '' : '<div class="html2pdf__page-break"></div>'}
            `;
        }

        return fullHtml;
    }

    window.openMasterReportPreviewModal = function () {
        const modal = document.getElementById('mprPreviewModal');
        const host = document.getElementById('mpr-preview-sheet-host');
        if (!modal || !host) return;
        host.innerHTML = buildMasterReportDocumentHtml(true);
        modal.classList.add('show');
    };

    window.closeMasterReportPreviewModal = function () {
        document.getElementById('mprPreviewModal')?.classList.remove('show');
    };

    window.exportMasterPositionReportPDF = async function () {
        const rows = MPR_STATE.lastFilteredRows || [];
        if (rows.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('No records to export', 'error');
            return;
        }
        if (typeof window.showToast === 'function') window.showToast('Generating PDF Report...', 'info');

        const html = buildMasterReportDocumentHtml(false);
        const modeFileMap = {
            did_not_get: 'Participants_Without_Selected_Positions',
            got_positions: 'Selected_Position_Winners',
            all_status: 'All_Participant_Status_Report'
        };
        const rawName = modeFileMap[MPR_STATE.mode] || 'Participant_Report';
        const outFile = typeof window.getFestFileName === 'function' ? window.getFestFileName(rawName, 'pdf') : `${rawName}.pdf`;

        try {
            if (typeof window.festosRenderPDF === 'function') {
                await window.festosRenderPDF(html, {
                    orientation: 'landscape',
                    filename: outFile,
                    width: 1080
                });
                if (typeof window.showToast === 'function') window.showToast('PDF Report Downloaded!', 'success');
                return;
            }
        } catch (err) {
            console.warn('[MasterReports] festosRenderPDF fallback:', err);
        }

        if (typeof html2pdf !== 'undefined') {
            const wrap = document.createElement('div');
            wrap.innerHTML = html;
            await html2pdf().set({
                margin: [8, 8, 8, 8],
                filename: outFile,
                image: { type: 'jpeg', quality: 0.96 },
                html2canvas: { scale: 2, useCORS: true },
                jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
            }).from(wrap).save();
            if (typeof window.showToast === 'function') window.showToast('PDF Report Downloaded!', 'success');
        }
    };

    // Global click-outside handler to close multi-select popovers
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.mpr-dd-wrap')) {
            document.querySelectorAll('.mpr-dd-menu.open').forEach(el => el.classList.remove('open'));
        }
    });

    window.initMasterPositionReports = function (forceFresh = false) {
        loadMasterPositionReports(forceFresh);
    };
    window.loadMasterPositionReports = loadMasterPositionReports;
})(window);
