// =========================================================================
// FESTOS TEAM MANAGER: ALL PARTICIPANT STATUS, COMPETITIONS, POSITIONS & EXPORTS
// Unified live status dashboard, preview modal, PDF & CSV exports
// =========================================================================

(function (window) {
    'use strict';

    const TMS_STATE = {
        viewMode: 'participant', // 'participant' | 'entry'
        search: '',
        categoryFilter: 'all',
        compFilter: 'all',
        statusFilter: 'all', // 'all' | 'winners' | 'p1' | 'p2' | 'p3' | 'no_pos' | 'graded' | 'awaiting' | 'absent' | 'zero'
        participantsData: [],
        entriesData: [],
        filteredRows: [],
        summary: {
            totalStudents: 0,
            totalEntries: 0,
            p1: 0,
            p2: 0,
            p3: 0,
            withoutPos: 0,
            zeroEvents: 0,
            totalPoints: 0
        }
    };

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function getActiveFid() {
        if (window.festosAuth && typeof window.festosAuth.getCurrentFestId === 'function') {
            return window.festosAuth.getCurrentFestId();
        }
        try {
            const u = JSON.parse(localStorage.getItem('festUser') || '{}');
            return u.fest_id || localStorage.getItem('festos_active_fest_id') || null;
        } catch (e) {
            return null;
        }
    }

    function getTeamName() {
        return (document.getElementById('team-name-title')?.innerText || 'MY TEAM').trim();
    }

    function formatPosText(effectivePos, rank, statusLabel) {
        if (effectivePos === 1) return '1st Place';
        if (effectivePos === 2) return '2nd Place';
        if (effectivePos === 3) return '3rd Place';
        if (rank && rank > 0) return `Rank #${rank}`;
        return statusLabel || 'Not Published';
    }

    // ---------------------------------------------------------------------
    // COMPUTE COMPLETE SQUAD STATUS (ALL STUDENTS, COMPETITIONS, POSITIONS)
    // ---------------------------------------------------------------------
    function computeTMAllParticipantStatus() {
        const students = (typeof globalStudents !== 'undefined' ? globalStudents : window.globalStudents) || [];
        const comps = (typeof globalComps !== 'undefined' ? globalComps : window.globalCompetitions) || [];
        const assignments = (typeof globalAssignments !== 'undefined' ? globalAssignments : window.globalAssignments) || [];
        const judgements = (typeof globalJudgements !== 'undefined' ? globalJudgements : window.globalJudgements) || [];
        const rawSettings = (typeof systemSettings !== 'undefined' ? systemSettings : window.systemSettings) || {};
        const settings = (typeof window.festosNormalizePointSettings === 'function')
            ? window.festosNormalizePointSettings(rawSettings)
            : rawSettings;
        const teamId = (typeof myTeamId !== 'undefined' ? myTeamId : window.myTeamId) || '';

        const compMap = new Map();
        comps.forEach(c => compMap.set(String(c.id), c));

        // Build per-competition ranking map (published competitions) matching computeTeamResults()
        const compJudgementsMap = {};
        judgements.forEach(j => {
            if (!j.competition_id || !j.participant_id || j.awarded_mark == null) return;
            const mark = parseFloat(j.awarded_mark);
            if (isNaN(mark)) return;
            const cId = String(j.competition_id);
            const pId = String(j.participant_id);
            if (!compJudgementsMap[cId]) compJudgementsMap[cId] = {};
            if (!compJudgementsMap[cId][pId]) compJudgementsMap[cId][pId] = [];
            compJudgementsMap[cId][pId].push(mark);
        });

        const thresholds = settings.thresholds || { aplus: 90, a: 70, b: 60, c: 50 };
        const posPoints = settings.pos_points || { p1: 3, p2: 2, p3: 1 };

        const compRankedByPart = {}; // compId -> { partId: rankedObj }
        const compGroupTeamResult = {}; // compId -> rankedObj for our team

        comps.filter(c => c.status === 'published').forEach(comp => {
            const cId = String(comp.id);
            const marksMap = compJudgementsMap[cId];
            if (!marksMap) return;

            const rankedArr = Object.entries(marksMap).map(([pId, marks]) => {
                let sorted = marks.slice().sort((a, b) => a - b);
                if (sorted.length >= 3) sorted = sorted.slice(1, sorted.length - 1);
                const avg = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
                return { pId, avgMark: avg };
            }).sort((a, b) => b.avgMark - a.avgMark);

            const maxMark = Number(comp.max_mark || 100);
            const limit = comp.max_participants || 1;
            const sizeCat = limit >= 4 ? 'large' : (limit >= 2 ? 'small' : 'solo');
            const defaultGradeTbl = sizeCat === 'large'
                ? { aplus: 15, a: 12, b: 10, c: 7 }
                : (sizeCat === 'small' ? { aplus: 12, a: 10, b: 7, c: 5 } : { aplus: 8, a: 7, b: 5, c: 3 });
            const gradePointsTable = settings[`points_${sizeCat}`] || defaultGradeTbl;

            let currentRank = 1;
            let currentDensePos = 0;
            let prevMark = -1;
            compRankedByPart[cId] = {};

            const myStudentIds = new Set(students.map(s => String(s.id)));

            rankedArr.forEach((entry, idx) => {
                if (entry.avgMark !== prevMark) {
                    currentRank = idx + 1;
                    currentDensePos++;
                }
                prevMark = entry.avgMark;

                const percent = maxMark > 0 ? (entry.avgMark / maxMark) * 100 : 0;
                let grade = '-';
                let gradePts = 0;
                if (percent >= 50) {
                    if (percent >= Number(thresholds.aplus ?? 90)) { grade = 'A+'; gradePts = Number(gradePointsTable.aplus || 0); }
                    else if (percent >= Number(thresholds.a ?? 70)) { grade = 'A'; gradePts = Number(gradePointsTable.a || 0); }
                    else if (percent >= Number(thresholds.b ?? 60)) { grade = 'B'; gradePts = Number(gradePointsTable.b || 0); }
                    else { grade = 'C'; gradePts = Number(gradePointsTable.c || 0); }
                }

                const effectivePos = currentDensePos <= 3 ? currentDensePos : (currentRank <= 3 ? currentRank : 0);
                let posPts = 0;
                if (effectivePos === 1) posPts = Number(posPoints.p1 || 0);
                else if (effectivePos === 2) posPts = Number(posPoints.p2 || 0);
                else if (effectivePos === 3) posPts = Number(posPoints.p3 || 0);

                const obj = {
                    avgMark: entry.avgMark,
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
                compRankedByPart[cId][entry.pId] = obj;
                if (comp.is_group && myStudentIds.has(entry.pId) && !compGroupTeamResult[cId]) {
                    compGroupTeamResult[cId] = obj;
                }
            });
        });

        // Map assignments by student
        const assignsByStudent = {};
        assignments.forEach(a => {
            const pId = String(a.participant_id);
            if (!assignsByStudent[pId]) assignsByStudent[pId] = [];
            assignsByStudent[pId].push(a);
        });

        const participantsData = [];
        const entriesData = [];
        let sumP1 = 0, sumP2 = 0, sumP3 = 0, sumWithoutPos = 0, sumZero = 0, sumPoints = 0;

        students.forEach(s => {
            const pId = String(s.id);
            const myAssigns = assignsByStudent[pId] || [];
            const studentEntries = [];
            let p1 = 0, p2 = 0, p3 = 0, graded = 0, publishedCount = 0, absentCount = 0, totalPts = 0;

            myAssigns.forEach(a => {
                const cId = String(a.competition_id);
                const comp = compMap.get(cId);
                if (!comp) return;

                const compStatus = String(comp.status || 'pending').toLowerCase();
                const isPublished = compStatus === 'published';
                let res = isPublished ? (compRankedByPart[cId]?.[pId] || null) : null;
                if (!res && isPublished && comp.is_group) {
                    res = compGroupTeamResult[cId] || null;
                }

                const isAbsent = a.is_present === false;
                let attendanceStr = 'PENDING';
                if (a.is_present === true) attendanceStr = 'PRESENT';
                else if (a.is_present === false) attendanceStr = 'ABSENT';

                let posKey = 'awaiting';
                let statusLabel = compStatus === 'ongoing' ? 'ONGOING' : (compStatus === 'completed' ? 'EVALUATING' : 'SCHEDULED');
                if (isAbsent && !res) {
                    posKey = 'absent';
                    statusLabel = 'ABSENT';
                    absentCount++;
                }

                let mark = null, maxMark = Number(comp.max_mark || 100), rank = null, effectivePos = 0, grade = '-', pts = 0;
                if (isPublished && res) {
                    publishedCount++;
                    mark = res.avgMark;
                    rank = res.rank;
                    effectivePos = res.effectivePos;
                    grade = res.grade;
                    pts = res.totalPts;
                    totalPts += pts;

                    if (effectivePos === 1) { p1++; posKey = 'p1'; }
                    else if (effectivePos === 2) { p2++; posKey = 'p2'; }
                    else if (effectivePos === 3) { p3++; posKey = 'p3'; }
                    else { posKey = 'other_rank'; }
                    if (grade && grade !== '-') graded++;
                    statusLabel = formatPosText(effectivePos, rank, 'PUBLISHED') + (grade !== '-' ? ` (${grade})` : '');
                } else if (isPublished && !res) {
                    publishedCount++;
                    posKey = isAbsent ? 'absent' : 'not_evaluated';
                    statusLabel = isAbsent ? 'ABSENT' : 'NO SCORE';
                }

                const entryObj = {
                    participantId: pId,
                    uniqueId: s.unique_id || 'N/A',
                    name: s.name || 'STUDENT',
                    categoryName: s.categories?.name || 'GENERAL',
                    className: s.class_name || '',
                    compId: cId,
                    compName: comp.name || 'EVENT',
                    compCategory: comp.categories?.name || 'GENERAL',
                    stageName: comp.stages?.name || 'TBD',
                    isGroup: !!comp.is_group,
                    isLeader: !!a.is_leader,
                    compStatus,
                    isPublished,
                    attendance: attendanceStr,
                    isAbsent,
                    mark,
                    maxMark,
                    rank,
                    effectivePos,
                    grade,
                    pts,
                    posKey,
                    statusLabel
                };

                studentEntries.push(entryObj);
                entriesData.push(entryObj);
            });

            const enrolledCount = studentEntries.length;
            let overallStatusKey = 'awaiting';
            let overallStatusText = 'AWAITING RESULTS';

            if (enrolledCount === 0) {
                overallStatusKey = 'zero';
                overallStatusText = 'ZERO ENROLLMENTS';
                sumZero++;
            } else if (p1 > 0 || p2 > 0 || p3 > 0) {
                overallStatusKey = 'winner';
                const labels = [];
                if (p1 > 0) labels.push(`${p1}x 1ST`);
                if (p2 > 0) labels.push(`${p2}x 2ND`);
                if (p3 > 0) labels.push(`${p3}x 3RD`);
                overallStatusText = `WINNER (${labels.join(', ')})`;
            } else if (publishedCount > 0 && graded > 0) {
                overallStatusKey = 'graded_no_podium';
                overallStatusText = 'GRADED (NO TOP 3)';
            } else if (publishedCount > 0) {
                overallStatusKey = 'no_pos';
                overallStatusText = 'NO POSITION WON';
            } else if (absentCount === enrolledCount) {
                overallStatusKey = 'absent';
                overallStatusText = 'ABSENT';
            }

            sumP1 += p1;
            sumP2 += p2;
            sumP3 += p3;
            if (p1 === 0 && p2 === 0 && p3 === 0) sumWithoutPos++;
            sumPoints += totalPts;

            participantsData.push({
                participantId: pId,
                uniqueId: s.unique_id || 'N/A',
                name: s.name || 'STUDENT',
                categoryName: s.categories?.name || 'GENERAL',
                className: s.class_name || '',
                dob: s.dob || '',
                teamId,
                enrolledCount,
                publishedCount,
                p1,
                p2,
                p3,
                gradedCount: graded,
                absentCount,
                totalPts,
                overallStatusKey,
                overallStatusText,
                entries: studentEntries
            });
        });

        participantsData.sort((a, b) => {
            if (b.p1 !== a.p1) return b.p1 - a.p1;
            if (b.totalPts !== a.totalPts) return b.totalPts - a.totalPts;
            return (a.name || '').localeCompare(b.name || '');
        });

        TMS_STATE.participantsData = participantsData;
        TMS_STATE.entriesData = entriesData;
        TMS_STATE.summary = {
            totalStudents: students.length,
            totalEntries: entriesData.length,
            p1: sumP1,
            p2: sumP2,
            p3: sumP3,
            withoutPos: sumWithoutPos,
            zeroEvents: sumZero,
            totalPoints: Math.round(sumPoints)
        };
    }

    function populateTMSDropdowns() {
        const cats = (typeof globalCategories !== 'undefined' ? globalCategories : window.globalCategories) || [];
        const comps = (typeof globalComps !== 'undefined' ? globalComps : window.globalCompetitions) || [];
        const catSel = document.getElementById('tms-filter-cat');
        const compSel = document.getElementById('tms-filter-comp');

        if (catSel) {
            const cur = catSel.value || 'all';
            const names = new Set();
            cats.forEach(c => { if (c.name) names.add(c.name); });
            TMS_STATE.participantsData.forEach(p => { if (p.categoryName) names.add(p.categoryName); });
            catSel.innerHTML = '<option value="all">ALL CATEGORIES</option>' +
                Array.from(names).sort().map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
            if (Array.from(catSel.options).some(o => o.value === cur)) catSel.value = cur;
        }

        if (compSel) {
            const cur = compSel.value || 'all';
            const usedIds = new Set(TMS_STATE.entriesData.map(e => e.compId));
            const relevantComps = comps.filter(c => usedIds.has(String(c.id))).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            compSel.innerHTML = '<option value="all">ALL COMPETITIONS</option>' +
                relevantComps.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.categories?.name ? ' (' + esc(c.categories.name) + ')' : ''}</option>`).join('');
            if (Array.from(compSel.options).some(o => o.value === cur)) compSel.value = cur;
        }
    }

    function getFilteredTMStatusRows() {
        const q = TMS_STATE.search;
        const cat = TMS_STATE.categoryFilter;
        const compId = TMS_STATE.compFilter;
        const st = TMS_STATE.statusFilter;

        if (TMS_STATE.viewMode === 'participant') {
            return TMS_STATE.participantsData.filter(p => {
                if (cat !== 'all' && p.categoryName !== cat && !p.entries.some(e => e.compCategory === cat)) return false;
                if (compId !== 'all' && !p.entries.some(e => e.compId === compId)) return false;

                if (st === 'winners' && p.p1 === 0 && p.p2 === 0 && p.p3 === 0) return false;
                else if (st === 'p1' && p.p1 === 0) return false;
                else if (st === 'p2' && p.p2 === 0) return false;
                else if (st === 'p3' && p.p3 === 0) return false;
                else if (st === 'no_pos' && (p.p1 > 0 || p.p2 > 0 || p.p3 > 0)) return false;
                else if (st === 'graded' && p.gradedCount === 0) return false;
                else if (st === 'awaiting' && p.overallStatusKey !== 'awaiting') return false;
                else if (st === 'absent' && p.absentCount === 0) return false;
                else if (st === 'zero' && p.enrolledCount > 0) return false;

                if (q) {
                    const hay = `${p.name} ${p.uniqueId} ${p.categoryName} ${p.entries.map(e => e.compName).join(' ')}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            });
        }

        // Entry / Competition-Wise view
        return TMS_STATE.entriesData.filter(e => {
            if (cat !== 'all' && e.categoryName !== cat && e.compCategory !== cat) return false;
            if (compId !== 'all' && e.compId !== compId) return false;

            if (st === 'winners' && !(e.effectivePos >= 1 && e.effectivePos <= 3)) return false;
            else if (st === 'p1' && e.effectivePos !== 1) return false;
            else if (st === 'p2' && e.effectivePos !== 2) return false;
            else if (st === 'p3' && e.effectivePos !== 3) return false;
            else if (st === 'no_pos' && (e.effectivePos >= 1 && e.effectivePos <= 3)) return false;
            else if (st === 'graded' && (!e.grade || e.grade === '-')) return false;
            else if (st === 'awaiting' && e.isPublished) return false;
            else if (st === 'absent' && !e.isAbsent) return false;
            else if (st === 'zero') return false;

            if (q) {
                const hay = `${e.name} ${e.uniqueId} ${e.categoryName} ${e.compName} ${e.stageName}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    // ---------------------------------------------------------------------
    // RENDER TEAM MANAGER STATUS & REPORTS UI
    // ---------------------------------------------------------------------
    window.renderTMStatusReports = function () {
        computeTMAllParticipantStatus();
        populateTMSDropdowns();

        const s = TMS_STATE.summary;
        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.innerText = String(val); };
        setTxt('tms-kpi-students', s.totalStudents);
        setTxt('tms-kpi-entries', s.totalEntries);
        setTxt('tms-kpi-medals', `${s.p1} / ${s.p2} / ${s.p3}`);
        setTxt('tms-kpi-nopos', s.withoutPos);
        setTxt('tms-kpi-zero', s.zeroEvents);
        setTxt('tms-kpi-points', s.totalPoints);

        document.querySelectorAll('.tms-view-btn').forEach(btn => {
            const active = btn.getAttribute('data-view') === TMS_STATE.viewMode;
            btn.className = active ? 'btn btn-primary tms-view-btn' : 'btn btn-outline tms-view-btn';
        });

        const rows = getFilteredTMStatusRows();
        TMS_STATE.filteredRows = rows;

        const thead = document.getElementById('tms-table-thead');
        const tbody = document.getElementById('tms-table-tbody');
        const countBadge = document.getElementById('tms-matching-count');
        if (countBadge) countBadge.innerText = `${rows.length} MATCHING ${TMS_STATE.viewMode === 'participant' ? 'PARTICIPANTS' : 'ENTRIES'}`;
        if (!thead || !tbody) return;

        if (TMS_STATE.viewMode === 'participant') {
            thead.innerHTML = `
                <tr>
                    <th style="width:45px; text-align:center;">#</th>
                    <th>CHEST ID</th>
                    <th>PARTICIPANT NAME</th>
                    <th>CATEGORY</th>
                    <th style="text-align:center;">EVENTS</th>
                    <th>COMPETITIONS &amp; POSITIONS</th>
                    <th>OVERALL STATUS</th>
                    <th style="text-align:right;">POINTS</th>
                </tr>
            `;
            if (rows.length === 0) {
                tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:2.5rem; color:var(--text-muted); font-weight:600;">NO PARTICIPANTS MATCH CURRENT FILTERS.</td></tr>';
                return;
            }
            tbody.innerHTML = rows.map((p, idx) => {
                const compsHtml = p.entries.length > 0
                    ? p.entries.map(e => {
                        let cls = 'badge-gray';
                        if (e.effectivePos === 1) cls = 'badge-gold';
                        else if (e.effectivePos === 2) cls = 'badge-silver';
                        else if (e.effectivePos === 3) cls = 'badge-bronze';
                        else if (e.grade && e.grade !== '-') cls = 'badge-grade';
                        else if (e.isAbsent) cls = 'badge-warning';
                        else if (!e.isPublished) cls = 'badge-rank';
                        return `<span class="badge ${cls}" style="font-size:0.72rem; margin:2px;">${esc(e.compName)}${e.isGroup ? ' (G)' : ''}: ${esc(e.statusLabel)}</span>`;
                    }).join('')
                    : '<span style="color:var(--text-muted); font-size:0.8rem;">NOT ENROLLED IN ANY EVENT</span>';

                let stBadge = `<span class="badge badge-gray">${esc(p.overallStatusText)}</span>`;
                if (p.overallStatusKey === 'winner') stBadge = `<span class="badge badge-gold">${esc(p.overallStatusText)}</span>`;
                else if (p.overallStatusKey === 'graded_no_podium') stBadge = `<span class="badge badge-grade">${esc(p.overallStatusText)}</span>`;
                else if (p.overallStatusKey === 'zero') stBadge = `<span class="badge badge-warning">${esc(p.overallStatusText)}</span>`;
                else if (p.overallStatusKey === 'awaiting') stBadge = `<span class="badge badge-rank">${esc(p.overallStatusText)}</span>`;

                return `
                    <tr>
                        <td data-label="#" style="text-align:center; font-weight:700; color:var(--text-muted);">${idx + 1}</td>
                        <td data-label="CHEST ID" style="font-family:monospace; font-weight:800; color:var(--primary);">${esc(p.uniqueId)}</td>
                        <td data-label="PARTICIPANT" style="font-weight:800; color:var(--text-main);">${esc(p.name)}${p.className ? `<div style="font-size:0.72rem; color:var(--text-muted);">${esc(p.className)}</div>` : ''}</td>
                        <td data-label="CATEGORY"><span class="badge badge-gray">${esc(p.categoryName)}</span></td>
                        <td data-label="EVENTS" style="text-align:center; font-weight:800;">${p.enrolledCount}</td>
                        <td data-label="COMPETITIONS & POSITIONS"><div style="display:flex; flex-wrap:wrap; gap:3px; max-width:360px;">${compsHtml}</div></td>
                        <td data-label="OVERALL STATUS">${stBadge}</td>
                        <td data-label="POINTS" style="text-align:right; font-weight:800; color:#047857;">+${p.totalPts}</td>
                    </tr>
                `;
            }).join('');
        } else {
            thead.innerHTML = `
                <tr>
                    <th style="width:45px; text-align:center;">#</th>
                    <th>CHEST ID</th>
                    <th>PARTICIPANT</th>
                    <th>COMPETITION</th>
                    <th>STAGE &amp; TYPE</th>
                    <th style="text-align:center;">ATTENDANCE</th>
                    <th style="text-align:center;">SCORE</th>
                    <th>POSITION &amp; GRADE</th>
                    <th style="text-align:right;">PTS</th>
                </tr>
            `;
            if (rows.length === 0) {
                tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:2.5rem; color:var(--text-muted); font-weight:600;">NO COMPETITION ENTRIES MATCH CURRENT FILTERS.</td></tr>';
                return;
            }
            tbody.innerHTML = rows.map((e, idx) => {
                let posBadge = `<span class="badge badge-gray">${esc(e.statusLabel)}</span>`;
                if (e.effectivePos === 1) posBadge = '<span class="badge badge-gold">1ST PLACE</span>';
                else if (e.effectivePos === 2) posBadge = '<span class="badge badge-silver">2ND PLACE</span>';
                else if (e.effectivePos === 3) posBadge = '<span class="badge badge-bronze">3RD PLACE</span>';
                else if (e.rank) posBadge = `<span class="badge badge-rank">RANK #${e.rank}</span>`;
                else if (!e.isPublished && !e.isAbsent) posBadge = `<span class="badge badge-rank">${esc(e.compStatus.toUpperCase())}</span>`;

                const gradeBadge = (e.grade && e.grade !== '-') ? `<span class="badge badge-grade">GR ${esc(e.grade)}</span>` : '';
                const attBadge = e.attendance === 'PRESENT'
                    ? '<span class="badge badge-success">PRESENT</span>'
                    : (e.attendance === 'ABSENT' ? '<span class="badge badge-warning">ABSENT</span>' : '<span class="badge badge-gray">PENDING</span>');

                return `
                    <tr>
                        <td data-label="#" style="text-align:center; font-weight:700; color:var(--text-muted);">${idx + 1}</td>
                        <td data-label="CHEST ID" style="font-family:monospace; font-weight:800; color:var(--primary);">${esc(e.uniqueId)}</td>
                        <td data-label="PARTICIPANT" style="font-weight:800;">${esc(e.name)}<div style="font-size:0.72rem; color:var(--text-muted);">${esc(e.categoryName)}</div></td>
                        <td data-label="COMPETITION" style="font-weight:700;">${esc(e.compName)}</td>
                        <td data-label="STAGE & TYPE"><span style="font-size:0.8rem; color:var(--text-muted); font-weight:600;">${esc(e.stageName)} • ${e.isGroup ? 'GROUP' : 'SOLO'}</span></td>
                        <td data-label="ATTENDANCE" style="text-align:center;">${attBadge}</td>
                        <td data-label="SCORE" style="text-align:center; font-weight:600;">${e.mark !== null ? `${e.mark.toFixed(2)} / ${e.maxMark}` : '-'}</td>
                        <td data-label="POSITION & GRADE"><div style="display:flex; gap:4px; flex-wrap:wrap; align-items:center;">${posBadge} ${gradeBadge}</div></td>
                        <td data-label="PTS" style="text-align:right; font-weight:800; color:#047857;">+${e.pts}</td>
                    </tr>
                `;
            }).join('');
        }
    };

    window.setTMStatusViewMode = function (mode) {
        TMS_STATE.viewMode = mode;
        window.renderTMStatusReports();
    };

    window.onTMStatusFilterChange = function () {
        TMS_STATE.search = (document.getElementById('tms-search-input')?.value || '').trim().toLowerCase();
        TMS_STATE.categoryFilter = document.getElementById('tms-filter-cat')?.value || 'all';
        TMS_STATE.compFilter = document.getElementById('tms-filter-comp')?.value || 'all';
        TMS_STATE.statusFilter = document.getElementById('tms-filter-status')?.value || 'all';
        window.renderTMStatusReports();
    };

    // ---------------------------------------------------------------------
    // TEAM STATUS REPORT: CSV & PDF EXPORTS + PREVIEW MODAL
    // ---------------------------------------------------------------------
    window.exportTMStatusCSV = function () {
        if (TMS_STATE.participantsData.length === 0) computeTMAllParticipantStatus();
        const rows = TMS_STATE.filteredRows.length > 0 ? TMS_STATE.filteredRows : getFilteredTMStatusRows();
        if (rows.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('No records to export', 'error');
            return;
        }

        const teamName = getTeamName().replace(/\s+/g, '_');
        const csvRows = TMS_STATE.viewMode === 'participant'
            ? rows.map((p, idx) => ({
                '#': String(idx + 1),
                'CHEST ID': String(p.uniqueId),
                'PARTICIPANT NAME': String(p.name),
                'CATEGORY': String(p.categoryName),
                'CLASS': String(p.className || '-'),
                'EVENTS ENROLLED': String(p.enrolledCount),
                '1ST PLACES': String(p.p1),
                '2ND PLACES': String(p.p2),
                '3RD PLACES': String(p.p3),
                'GRADES WON': String(p.gradedCount),
                'COMPETITIONS & STATUS': p.entries.map(e => `${e.compName}${e.isGroup ? ' (Group)' : ''}: ${e.statusLabel}`).join(' | ') || 'None',
                'OVERALL STATUS': String(p.overallStatusText),
                'TOTAL POINTS': String(p.totalPts)
            }))
            : rows.map((e, idx) => ({
                '#': String(idx + 1),
                'CHEST ID': String(e.uniqueId),
                'PARTICIPANT NAME': String(e.name),
                'CATEGORY': String(e.categoryName),
                'COMPETITION': String(e.compName),
                'TYPE': e.isGroup ? 'GROUP' : 'SOLO',
                'STAGE': String(e.stageName),
                'COMP STATUS': String(e.compStatus).toUpperCase(),
                'ATTENDANCE': String(e.attendance),
                'SCORE': e.mark !== null ? `${e.mark.toFixed(2)} / ${e.maxMark}` : '-',
                'POSITION / RESULT': formatPosText(e.effectivePos, e.rank, e.statusLabel),
                'GRADE': String(e.grade || '-'),
                'POINTS': String(e.pts)
            }));

        const title = `${getTeamName()} - Participant Status Report (${TMS_STATE.statusFilter.toUpperCase()})`;
        if (typeof window.festosExportCSV === 'function') {
            window.festosExportCSV(`${teamName}_Participant_Status`, csvRows, title);
        }
        if (typeof window.showToast === 'function') window.showToast('Team Status CSV Downloaded!', 'success');
    };

    function buildTMStatusPdfHtml(forPreview = false) {
        if (TMS_STATE.participantsData.length === 0) computeTMAllParticipantStatus();
        const rows = TMS_STATE.filteredRows.length > 0 ? TMS_STATE.filteredRows : getFilteredTMStatusRows();
        const s = TMS_STATE.summary;
        const teamName = getTeamName();
        const activeFid = getActiveFid();
        const filterSubtitle = `TEAM: ${teamName} | CATEGORY: ${TMS_STATE.categoryFilter.toUpperCase()} | FILTER: ${TMS_STATE.statusFilter.toUpperCase()}`;

        const makeHeader = () => (typeof window.festosGetPDFHeaderHTML === 'function')
            ? window.festosGetPDFHeaderHTML(`${teamName.toUpperCase()} &bull; PARTICIPANT STATUS REPORT`, activeFid, {
                badge: `${rows.length} RECORDS`,
                subtitle: filterSubtitle
            })
            : `<div style="border-bottom:2px solid #0F172A; padding-bottom:10px; margin-bottom:14px;"><h2 style="margin:0;">${esc(teamName)} - PARTICIPANT STATUS REPORT</h2><div style="font-size:11px; color:#475569;">${esc(filterSubtitle)}</div></div>`;

        const makeFooter = (p, total) => (typeof window.festosGetPDFFooterHTML === 'function')
            ? window.festosGetPDFFooterHTML(p, total, `${teamName} Official Status Ledger`)
            : `<div style="margin-top:16px; font-size:10px; color:#64748B; text-align:right;">Page ${p} of ${total}</div>`;

        const kpisHtml = `
            <div style="display:grid; grid-template-columns:repeat(6, 1fr); gap:8px; margin-bottom:14px;">
                <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#64748B;">SQUAD SIZE</div>
                    <div style="font-size:16px; font-weight:900; color:#0F172A;">${s.totalStudents}</div>
                </div>
                <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#64748B;">ENTRIES</div>
                    <div style="font-size:16px; font-weight:900; color:#2563EB;">${s.totalEntries}</div>
                </div>
                <div style="background:#FFFBEB; border:1px solid #FCD34D; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#92400E;">MEDALS (1/2/3)</div>
                    <div style="font-size:14px; font-weight:900; color:#B45309;">${s.p1}/${s.p2}/${s.p3}</div>
                </div>
                <div style="background:#F8FAFC; border:1px solid #CBD5E1; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#64748B;">NO TOP 3</div>
                    <div style="font-size:16px; font-weight:900; color:#475569;">${s.withoutPos}</div>
                </div>
                <div style="background:#FEF2F2; border:1px solid #FECACA; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#991B1B;">0 EVENTS</div>
                    <div style="font-size:16px; font-weight:900; color:#DC2626;">${s.zeroEvents}</div>
                </div>
                <div style="background:#ECFDF5; border:1px solid #A7F3D0; border-radius:6px; padding:8px; text-align:center;">
                    <div style="font-size:9px; font-weight:700; color:#065F46;">POINTS</div>
                    <div style="font-size:16px; font-weight:900; color:#047857;">${s.totalPoints}</div>
                </div>
            </div>
        `;

        const headRow = TMS_STATE.viewMode === 'participant'
            ? `<tr style="background:#0F172A; color:white; font-size:9px;">
                <th style="padding:7px 5px; text-align:center; width:30px;">#</th>
                <th style="padding:7px 6px; width:82px;">CHEST ID</th>
                <th style="padding:7px 8px;">PARTICIPANT</th>
                <th style="padding:7px 6px; width:90px;">CATEGORY</th>
                <th style="padding:7px 5px; text-align:center; width:45px;">EVTS</th>
                <th style="padding:7px 8px;">COMPETITIONS &amp; POSITIONS</th>
                <th style="padding:7px 8px; width:130px;">STATUS</th>
                <th style="padding:7px 6px; text-align:right; width:50px;">PTS</th>
               </tr>`
            : `<tr style="background:#0F172A; color:white; font-size:9px;">
                <th style="padding:7px 5px; text-align:center; width:30px;">#</th>
                <th style="padding:7px 6px; width:82px;">CHEST ID</th>
                <th style="padding:7px 8px;">PARTICIPANT</th>
                <th style="padding:7px 8px;">COMPETITION</th>
                <th style="padding:7px 6px; width:85px;">STAGE</th>
                <th style="padding:7px 6px; text-align:center; width:68px;">ATTENDANCE</th>
                <th style="padding:7px 6px; text-align:center; width:72px;">SCORE</th>
                <th style="padding:7px 8px; width:115px;">POSITION</th>
                <th style="padding:7px 6px; text-align:center; width:42px;">GR</th>
                <th style="padding:7px 6px; text-align:right; width:45px;">PTS</th>
               </tr>`;

        const rowsPerPage = forPreview ? Math.max(rows.length, 1) : 22;
        const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));
        let fullHtml = '';

        for (let page = 0; page < totalPages; page++) {
            const slice = rows.slice(page * rowsPerPage, (page + 1) * rowsPerPage);
            const isLast = page === totalPages - 1;
            const bodyRows = slice.length > 0
                ? slice.map((item, idx) => {
                    const i = page * rowsPerPage + idx;
                    const bg = i % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
                    if (TMS_STATE.viewMode === 'participant') {
                        const compsTxt = item.entries.length > 0
                            ? item.entries.map(e => `${e.compName}${e.isGroup ? ' (G)' : ''}: ${e.statusLabel}`).join(' | ')
                            : 'No Competitions Assigned';
                        return `
                            <tr style="page-break-inside:avoid; break-inside:avoid;">
                                <td style="padding:6px 5px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${i + 1}</td>
                                <td style="padding:6px; border-bottom:1px solid #E2E8F0; font-family:monospace; font-weight:700; color:#4F46E5; background:${bg};">${esc(item.uniqueId)}</td>
                                <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; color:#0F172A; background:${bg};">${esc(item.name)}</td>
                                <td style="padding:6px; border-bottom:1px solid #E2E8F0; background:${bg};">${esc(item.categoryName)}</td>
                                <td style="padding:6px 5px; border-bottom:1px solid #E2E8F0; text-align:center; font-weight:700; background:${bg};">${item.enrolledCount}</td>
                                <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-size:9.5px; background:${bg};">${esc(compsTxt)}</td>
                                <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; background:${bg};">${esc(item.overallStatusText)}</td>
                                <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:right; font-weight:800; color:#047857; background:${bg};">+${item.totalPts}</td>
                            </tr>
                        `;
                    }
                    return `
                        <tr style="page-break-inside:avoid; break-inside:avoid;">
                            <td style="padding:6px 5px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${i + 1}</td>
                            <td style="padding:6px; border-bottom:1px solid #E2E8F0; font-family:monospace; font-weight:700; color:#4F46E5; background:${bg};">${esc(item.uniqueId)}</td>
                            <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; color:#0F172A; background:${bg};">${esc(item.name)}</td>
                            <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:600; background:${bg};">${esc(item.compName)}${item.isGroup ? ' (G)' : ''}</td>
                            <td style="padding:6px; border-bottom:1px solid #E2E8F0; background:${bg};">${esc(item.stageName)}</td>
                            <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${esc(item.attendance)}</td>
                            <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:center; background:${bg};">${item.mark !== null ? `${item.mark.toFixed(2)}/${item.maxMark}` : '-'}</td>
                            <td style="padding:6px 8px; border-bottom:1px solid #E2E8F0; font-weight:700; background:${bg};">${esc(formatPosText(item.effectivePos, item.rank, item.statusLabel))}</td>
                            <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:center; font-weight:700; background:${bg};">${esc(item.grade || '-')}</td>
                            <td style="padding:6px; border-bottom:1px solid #E2E8F0; text-align:right; font-weight:800; color:#047857; background:${bg};">+${item.pts}</td>
                        </tr>
                    `;
                }).join('')
                : '<tr><td colspan="10" style="text-align:center; padding:24px; color:#64748B;">No records matched current filters.</td></tr>';

            fullHtml += `
                <div class="pdf-page" style="padding:20px 24px; width:100%; box-sizing:border-box; background:white; font-family:Inter, sans-serif;">
                    ${makeHeader()}
                    ${page === 0 ? kpisHtml : ''}
                    <table style="width:100%; border-collapse:collapse; border:1px solid #CBD5E1; font-size:10px; color:#334155;">
                        <thead>${headRow}</thead>
                        <tbody>${bodyRows}</tbody>
                    </table>
                    ${makeFooter(page + 1, totalPages)}
                </div>
                ${isLast ? '' : '<div class="html2pdf__page-break"></div>'}
            `;
        }

        return fullHtml;
    }

    window.openTMStatusPreviewModal = function () {
        const modal = document.getElementById('tmsPreviewModal');
        const host = document.getElementById('tms-preview-sheet-host');
        if (!modal || !host) return;
        host.innerHTML = buildTMStatusPdfHtml(true);
        modal.classList.add('show');
    };

    window.closeTMStatusPreviewModal = function () {
        document.getElementById('tmsPreviewModal')?.classList.remove('show');
    };

    window.exportTMStatusPDF = async function () {
        if (typeof window.showToast === 'function') window.showToast('Generating Team Status PDF...', 'info');
        const teamName = getTeamName().replace(/\s+/g, '_');
        const html = buildTMStatusPdfHtml(false);
        const filename = typeof window.getFestFileName === 'function'
            ? window.getFestFileName(`${teamName}_Participant_Status`, 'pdf')
            : `${teamName}_Participant_Status.pdf`;

        try {
            if (typeof window.festosRenderPDF === 'function') {
                await window.festosRenderPDF(html, { orientation: 'landscape', filename, width: 1080 });
                if (typeof window.showToast === 'function') window.showToast('Team Status PDF Downloaded!', 'success');
                return;
            }
        } catch (err) {
            console.warn('[TeamStatus] festosRenderPDF fallback:', err);
        }

        if (typeof html2pdf !== 'undefined') {
            const wrap = document.createElement('div');
            wrap.innerHTML = html;
            await html2pdf().set({
                margin: [8, 8, 8, 8],
                filename,
                image: { type: 'jpeg', quality: 0.96 },
                html2canvas: { scale: 2, useCORS: true },
                jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
            }).from(wrap).save();
            if (typeof window.showToast === 'function') window.showToast('Team Status PDF Downloaded!', 'success');
        }
    };

    // Quick Results & Directory CSV/PDF helpers for existing Team Manager tabs
    window.exportTeamResultsCSV = function () {
        const ptr = (typeof processedTeamResults !== 'undefined' ? processedTeamResults : window.processedTeamResults);
        const items = ptr?.participants || [];
        const rows = [];
        let idx = 1;
        items.forEach(item => {
            const s = item.student;
            item.results.forEach(r => {
                rows.push({
                    '#': String(idx++),
                    'CHEST ID': String(s.unique_id || 'N/A'),
                    'PARTICIPANT': String(s.name || 'N/A'),
                    'CATEGORY': String(s.categories?.name || 'GENERAL'),
                    'COMPETITION': String(r.competitionName || ''),
                    'TYPE': r.isGroup ? (r.isLeader ? 'GROUP (LEADER)' : 'GROUP') : 'SOLO',
                    'STAGE': String(r.stageName || ''),
                    'SCORE': r.mark !== null ? `${r.mark.toFixed(2)} / ${r.maxMark}` : '-',
                    'RANK': r.rank === 1 ? '1st Place' : (r.rank === 2 ? '2nd Place' : (r.rank === 3 ? '3rd Place' : (r.rank ? `Rank #${r.rank}` : 'Participated'))),
                    'GRADE': String(r.grade || '-'),
                    'POINTS': String(r.totalPts || 0)
                });
            });
        });
        if (rows.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('No published results to export', 'error');
            return;
        }
        const teamName = getTeamName().replace(/\s+/g, '_');
        if (typeof window.festosExportCSV === 'function') {
            window.festosExportCSV(`${teamName}_Official_Results`, rows, `${getTeamName()} - Official Results`);
        }
        if (typeof window.showToast === 'function') window.showToast('Results CSV Downloaded!', 'success');
    };

    window.exportTeamDirectoryCSV = function () {
        const students = (typeof globalStudents !== 'undefined' ? globalStudents : window.globalStudents) || [];
        const assigns = (typeof globalAssignments !== 'undefined' ? globalAssignments : window.globalAssignments) || [];
        const comps = (typeof globalComps !== 'undefined' ? globalComps : window.globalCompetitions) || [];
        if (students.length === 0) {
            if (typeof window.showToast === 'function') window.showToast('No students to export', 'error');
            return;
        }
        const compMap = new Map(comps.map(c => [String(c.id), c.name]));
        const rows = students.map((s, idx) => {
            const myAs = assigns.filter(a => String(a.participant_id) === String(s.id));
            return {
                '#': String(idx + 1),
                'CHEST ID': String(s.unique_id || 'N/A'),
                'STUDENT NAME': String(s.name || ''),
                'CATEGORY': String(s.categories?.name || 'GENERAL'),
                'CLASS': String(s.class_name || '-'),
                'DOB': String(s.dob || '-'),
                'EVENTS COUNT': String(myAs.length),
                'ENROLLED COMPETITIONS': myAs.map(a => compMap.get(String(a.competition_id)) || '').filter(Boolean).join(' | ') || 'None'
            };
        });
        const teamName = getTeamName().replace(/\s+/g, '_');
        if (typeof window.festosExportCSV === 'function') {
            window.festosExportCSV(`${teamName}_Directory`, rows, `${getTeamName()} - Student Directory`);
        }
        if (typeof window.showToast === 'function') window.showToast('Directory CSV Downloaded!', 'success');
    };
})(window);
