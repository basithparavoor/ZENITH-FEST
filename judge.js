const SUPABASE_URL = 'https://amdpvvwgttzzwaxnufcs.supabase.co';
const SUPABASE_KEY = 'sb_publishable_XkHBI5AuYWo4klAdKWI1ag_mp4psVSA';
const supabaseClient = window.supabaseClient || (window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null);
if (typeof window !== 'undefined') window.supabaseClient = supabaseClient;

let currentCompId = null;
let currentMaxMark = 0;
let user = null; 
let globalJudgeComps = []; // NEW: Caches the fetched competitions for filtering

// Dynamic Layout Padding Adjustment
function adjustLayoutPadding() {
    const navChild = document.querySelector('.top-nav-bar') || document.querySelector('.navbar > div:first-child') || document.querySelector('.navbar');
    const navHeight = navChild ? navChild.offsetHeight : 52;
    document.body.style.paddingTop = `${Math.max(navHeight, 52) + 16}px`;
}
window.addEventListener('resize', adjustLayoutPadding);

// Collapsible Filter Drawer Toggle
function toggleFilterDrawer() {
    const drawer = document.getElementById('filter-drawer');
    const btn = document.getElementById('filter-toggle-btn');
    if (!drawer) return;
    const isHidden = window.getComputedStyle(drawer).display === 'none';
    if (isHidden) {
        drawer.style.display = 'block';
        if (btn) btn.classList.add('active');
        const searchInput = document.getElementById('judgeSearch');
        if (searchInput) searchInput.focus();
    } else {
        drawer.style.display = 'none';
        if (btn) btn.classList.remove('active');
    }
    adjustLayoutPadding();
}
window.toggleFilterDrawer = toggleFilterDrawer;

// 1. Initialize App and Auth
async function initializeApp() {
    user = JSON.parse(localStorage.getItem('festUser'));
    if (!user) {
        window.location.href = 'index.html';
        return; 
    }

    const fid = (window.festosAuth && window.festosAuth.getCurrentFestId()) || user.fest_id;

    if (typeof festosMultiRole !== 'undefined') {
        try {
            await festosMultiRole.loadRoles(fid);
        } catch(e) {}
    }

    const roles = (typeof festosMultiRole !== 'undefined') 
        ? festosMultiRole.getUserRoles(user) 
        : (user.roles || [user.role]);

    // Security Check
    const isAuthorized = user.role === 'judge' || 
                         user.role === 'master_admin' || 
                         user.role === 'admin' || 
                         user.role === 'super_admin' ||
                         roles.includes('judge') ||
                         roles.includes('admin') ||
                         roles.includes('master_admin');

    if (!isAuthorized) {
        window.location.href = 'index.html';
        return; 
    }

    // Align active role to judge if accessing judge panel
    if (roles.includes('judge') && user.role !== 'judge' && user.role !== 'master_admin' && user.role !== 'admin' && user.role !== 'super_admin') {
        user.role = 'judge';
        localStorage.setItem('festUser', JSON.stringify(user));
    }

    // Mount multi-role toggle button into top bar & bottom nav
    if (typeof festosMultiRole !== 'undefined') {
        festosMultiRole.mount();
    }

    // Update UI
    let roleDisplay = (user.role === 'master_admin' || user.role === 'admin') ? ' (Admin)' : '';
    const welcomeMsg = document.getElementById('welcome-msg') || document.getElementById('judge-name');
    if (welcomeMsg) {
        welcomeMsg.innerText = `Welcome, ${user.username || user.email}${roleDisplay}`;
    }
    const judgeName = document.getElementById('judge-name');
    if (judgeName && judgeName !== welcomeMsg) {
        judgeName.innerText = `Welcome, ${user.username || user.email}${roleDisplay}`;
    }

    adjustLayoutPadding();
    loadDashboard(); 
    setupLiveJudgeSync();
}

// Live Realtime Sync & Background Polling for status updates (e.g. Manager Reopen to Live Event)
function setupLiveJudgeSync() {
    // 1. Polling interval every 12 seconds when viewing dashboard
    setInterval(() => {
        const evalView = document.getElementById('evaluation-view');
        if (!evalView || evalView.style.display === 'none') {
            loadDashboard(true);
        }
    }, 12000);

    // 2. Realtime listener for Postgres competition updates
    try {
        if (supabaseClient && typeof supabaseClient.channel === 'function') {
            const festId = window.festosAuth ? window.festosAuth.getCurrentFestId() : null;
            const chanName = festId ? `judge-comps-sync-${festId}` : 'judge-comps-sync';
            supabaseClient
                .channel(chanName)
                .on('postgres_changes', { event: '*', schema: 'public', table: 'competitions' }, () => {
                    const evalView = document.getElementById('evaluation-view');
                    if (!evalView || evalView.style.display === 'none') {
                        loadDashboard(true);
                    }
                })
                .subscribe();
        }
    } catch(e) {
        console.warn("Could not attach judge realtime channel:", e);
    }
}

// Helper to detect offstage competition accurately
function isCompOffstage(comp) {
    if (!comp) return false;
    if (comp.is_offstage) return true;
    if (comp.stages?.name && comp.stages.name.toUpperCase().includes('OFFSTAGE')) return true;
    if (comp.stage_id && window.stageOffstageFlags && window.stageOffstageFlags[comp.stage_id]) return true;
    return false;
}

// Helper to detect if scheduled time has elapsed (overdue)
function isCompScheduledTimeEnded(comp) {
    const sched = comp?.schedule || (window.masterSchedule ? window.masterSchedule[comp?.id] : null);
    if (!sched || !sched.date) return false;
    const toTime = sched.to_time || sched.time;
    if (!toTime) return false;
    const endDateTime = new Date(`${sched.date}T${toTime}`);
    if (isNaN(endDateTime)) return false;
    return new Date() > endDateTime;
}

// 2. Load Assigned Competitions
async function loadDashboard(silent = false) {
    const container = document.getElementById('competitions-container');
    if (!silent) {
        container.innerHTML = `<div style="text-align: center; padding: 3rem 1rem;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary); margin-bottom: 1rem;"></i><p style="color: var(--text-muted); font-weight: 600;">Loading assignments...</p></div>`;
        adjustLayoutPadding();
    }

    // Fetch Master Schedule for schedule and overdue detection
    try {
        const activeFid = window.festosAuth ? window.festosAuth.getCurrentFestId() : null;
        const val = window.festosGetSetting ? await window.festosGetSetting('master_schedule', activeFid) : null;
        window.masterSchedule = val || {};
    } catch(e) {
        window.masterSchedule = window.masterSchedule || {};
    }

    globalJudgeComps = []; // Reset global state

    if (user.role === 'master_admin' || user.role === 'admin') {
        
        let compQuery = supabaseClient
            .from('competitions')
            .select('*, categories(name), stages(id, name)')
            .in('status', ['registration', 'ongoing', 'valuation']);
            
        if (window.festosApplyFilter) {
            compQuery = window.festosApplyFilter(compQuery);
        }

        const { data: allComps, error } = await compQuery;
            
        if (error) {
            container.innerHTML = `<p style="color: #EF4444; text-align:center; font-weight: 600; padding: 2rem;">Failed to load competitions.</p>`;
            adjustLayoutPadding();
            return;
        }

        (allComps || []).forEach(comp => {
            globalJudgeComps.push(comp);
        });

    } else {
        let assignQuery = supabaseClient
            .from('judgements')
            .select(`
                competition_id, 
                competitions!inner(id, name, max_mark, status, is_offstage, stage_id, categories(name), stages(id, name))
            `)
            .eq('judge_id', user.id)
            .is('participant_id', null)
            .in('competitions.status', ['registration', 'ongoing', 'valuation']);
        if (window.festosApplyFilter) {
            assignQuery = window.festosApplyFilter(assignQuery);
        }
        const { data: assignments, error: assignError } = await assignQuery;

        if (assignError) {
            container.innerHTML = `<p style="color: #EF4444; text-align:center; font-weight: 600; padding: 2rem;">Failed to load assignments.</p>`;
            adjustLayoutPadding();
            return;
        }
        
        if (assignments && assignments.length > 0) {
            const seenCompIds = new Set();
            assignments.forEach(row => {
                if (row.competitions && !seenCompIds.has(row.competition_id)) {
                    seenCompIds.add(row.competition_id);
                    globalJudgeComps.push(row.competitions);
                }
            });
        }
    }

    // Attach master schedule & check if this judge already has existing marks for each comp
    const activeCompIds = globalJudgeComps.map(c => c.id);
    const judgeExistingMarksSet = new Set();
    if (activeCompIds.length > 0) {
        let marksQuery = supabaseClient
            .from('judgements')
            .select('competition_id')
            .in('competition_id', activeCompIds)
            .eq('judge_id', user.id)
            .not('awarded_mark', 'is', null);
        if (window.festosApplyFilter) marksQuery = window.festosApplyFilter(marksQuery);
        const { data: myMarks } = await marksQuery;
        (myMarks || []).forEach(m => judgeExistingMarksSet.add(m.competition_id));
    }

    globalJudgeComps.forEach(c => {
        c.schedule = c.schedule || (window.masterSchedule ? window.masterSchedule[c.id] : null);
        c.hasExistingMarks = judgeExistingMarksSet.has(c.id);
    });

    // Dynamic sorting:
    // 1. Actionable evaluations first (uncompleted: valuation -> ongoing -> registration)
    // 2. Already evaluated/judged competitions (hasExistingMarks === true) pushed down
    // 3. Alphabetical by competition name
    globalJudgeComps.sort((a, b) => {
        const aDone = !!a.hasExistingMarks;
        const bDone = !!b.hasExistingMarks;
        if (aDone !== bDone) return aDone ? 1 : -1;

        const statusPriority = { 'valuation': 1, 'ongoing': 2, 'registration': 3, 'pending': 4 };
        const aPri = statusPriority[a.status] || 5;
        const bPri = statusPriority[b.status] || 5;
        if (aPri !== bPri) return aPri - bPri;
        return (a.name || '').localeCompare(b.name || '');
    });

    // Populate Category Dropdown Dynamically
    const catFilter = document.getElementById('judgeCategoryFilter');
    if (catFilter) {
        const currentSelected = catFilter.value;
        const uniqueCategories = [...new Set(globalJudgeComps.map(c => c.categories?.name || 'UNCATEGORIZED'))];
        catFilter.innerHTML = '<option value="">All Categories</option>';
        uniqueCategories.forEach(cat => {
            catFilter.innerHTML += `<option value="${cat}">${cat}</option>`;
        });
        if (uniqueCategories.includes(currentSelected)) {
            catFilter.value = currentSelected;
        }
    }

    // Render the UI
    filterJudgeCompetitions();
}

// 2.1 Search and Filter Logic
function filterJudgeCompetitions() {
    const searchVal = document.getElementById('judgeSearch') ? document.getElementById('judgeSearch').value.toLowerCase().trim() : '';
    const catVal = document.getElementById('judgeCategoryFilter') ? document.getElementById('judgeCategoryFilter').value : '';

    // Update active filter indicator dot on header icon button
    const filterDot = document.getElementById('filter-badge-dot');
    if (filterDot) {
        const hasActiveFilter = !!searchVal || catVal !== "";
        filterDot.style.display = hasActiveFilter ? 'block' : 'none';
    }

    const filtered = globalJudgeComps.filter(comp => {
        const matchSearch = comp.name.toLowerCase().includes(searchVal);
        const compCategory = comp.categories?.name || 'UNCATEGORIZED';
        const matchCat = catVal === "" || compCategory === catVal;
        
        return matchSearch && matchCat;
    });

    renderDashboard(filtered);
}

// 2.2 UI Rendering Engine
function renderDashboard(data) {
    const container = document.getElementById('competitions-container');
    container.innerHTML = '';

    if (data.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem; background: var(--bg-surface); border-radius: var(--radius-lg); border: 2px dashed var(--border);">
                <i class="fa-solid fa-clipboard-check" style="font-size: 2.5rem; color: #CBD5E1; margin-bottom: 0.75rem;"></i>
                <p style="color: var(--text-muted); font-size: 0.95rem; font-weight: 600;">No assignments pending.</p>
            </div>`;
        adjustLayoutPadding();
        return;
    }

    data.forEach(comp => {
        const offstage = isCompOffstage(comp);
        const isValuation = (comp.status === 'valuation');
        const isOngoing = (comp.status === 'ongoing');
        const isReg = (comp.status === 'registration');
        const isAdmin = (user.role === 'master_admin' || user.role === 'admin' || user.role === 'super_admin');
        const timeEnded = isCompScheduledTimeEnded(comp);

        // Evaluation readiness:
        // - Any competition in 'valuation' is ALWAYS ready to evaluate
        // - Any competition in 'ongoing' (Live Event) is ready for valuation (including reopened, onstage, offstage, and overdue!)
        // - Master Admin / Admin has full direct override access
        const isReady = isValuation || isOngoing || isAdmin;
        
        let statusText = 'Starts Soon';
        let badgeColor = '#D97706';
        let badgeBg = 'var(--warning-light)';

        if (comp.status === 'published') {
            statusText = 'Result Published';
            badgeColor = '#059669';
            badgeBg = '#ECFDF5';
        } else if (comp.status === 'judgement_complete') {
            statusText = 'Completed';
            badgeColor = '#7C3AED';
            badgeBg = '#EDE9FE';
        } else if (isValuation) {
            if (comp.hasExistingMarks) {
                statusText = 'Valuation Completed';
                badgeColor = '#059669';
                badgeBg = '#ECFDF5';
            } else {
                statusText = 'In Valuation';
                badgeColor = '#B45309';
                badgeBg = '#FEF3C7';
            }
        } else if (isOngoing) {
            if (comp.hasExistingMarks) {
                statusText = 'Live (Reopened)';
                badgeColor = '#7C3AED';
                badgeBg = '#EDE9FE';
            } else {
                statusText = 'Live / Ongoing';
                badgeColor = 'var(--success)';
                badgeBg = 'var(--success-light)';
            }
        } else if (isReg) {
            if (comp.hasExistingMarks) {
                statusText = 'Evaluated';
                badgeColor = '#059669';
                badgeBg = '#ECFDF5';
            } else {
                statusText = isAdmin ? 'In Registration (Admin Override)' : 'In Registration';
                badgeColor = isAdmin ? 'var(--primary)' : '#64748B';
                badgeBg = isAdmin ? 'var(--primary-light)' : '#F1F5F9';
            }
        } else if (isAdmin) {
            if (comp.hasExistingMarks) {
                statusText = 'Evaluated (Admin)';
                badgeColor = '#059669';
                badgeBg = '#ECFDF5';
            } else {
                statusText = 'Scheduled (Admin Access)';
                badgeColor = '#4F46E5';
                badgeBg = '#EEF2FF';
            }
        }

        const btnState = isReady ? '' : 'disabled';
        let btnText = isReady ? (comp.hasExistingMarks ? 'View / Update Marks' : 'Evaluate Now') : 'Waiting...';
        const categoryName = comp.categories?.name || 'UNCATEGORIZED';

        const overduePill = timeEnded ? `
            <span class="comp-card-overdue" style="display: inline-flex; align-items: center; gap: 0.25rem; font-size: 0.68rem; font-weight: 800; color: #B45309; background: #FEF3C7; padding: 0.2rem 0.55rem; border-radius: 6px; border: 1px solid #FDE68A;">
                <i class="fa-solid fa-clock-rotate-left"></i> Overdue
            </span>
        ` : '';

        const schedTimeBadge = (comp.schedule && comp.schedule.time) ? `
            <span class="comp-card-time" style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); background: var(--bg-main); padding: 0.2rem 0.5rem; border-radius: 6px; border: 1px solid var(--border); display: inline-flex; align-items: center; gap: 0.3rem;">
                <i class="fa-regular fa-clock"></i> ${comp.schedule.time}${comp.schedule.to_time ? ' - ' + comp.schedule.to_time : ''}
            </span>
        ` : '';
        
        const card = document.createElement('div');
        card.className = 'card comp-card';
        card.innerHTML = `
            <div class="comp-card-inner">
                <div style="flex: 1;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; gap: 0.5rem; flex-wrap: wrap;">
                        <div style="display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
                            <span class="comp-card-category" style="font-size: 0.72rem; font-weight: 800; color: var(--primary); letter-spacing: 0.04em; background: #EEF2FF; padding: 0.25rem 0.6rem; border-radius: 6px; border: 1px solid rgba(99, 102, 241, 0.15);">${categoryName}</span>
                            ${schedTimeBadge}
                        </div>
                        <div style="display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                            ${overduePill}
                            <span class="comp-card-status" style="display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.72rem; font-weight: 700; color: ${badgeColor}; background: ${badgeBg}; padding: 0.25rem 0.6rem; border-radius: 6px;">
                                <span class="status-dot" style="display: inline-block; width: 6px; height: 6px; background: ${badgeColor}; border-radius: 50%;"></span>
                                ${statusText}
                            </span>
                        </div>
                    </div>
                    <h3 class="comp-card-title" style="margin-bottom: 0.25rem; font-size: 1.15rem; font-weight: 800; letter-spacing: -0.01em; color: var(--text-main); line-height: 1.3;">${comp.name}</h3>
                    <p class="comp-card-meta" style="color: var(--text-muted); font-size: 0.82rem; font-weight: 600;">
                        MAX SCORE: <span class="comp-card-max-mark" style="color: var(--text-main); font-weight: 800;">${comp.max_mark}</span>
                        ${comp.stages?.name ? ` &bull; <span class="comp-card-stage" style="color: var(--text-muted); font-weight: 700;"><i class="fa-solid fa-microphone-lines" style="font-size: 0.75rem;"></i> ${comp.stages.name}</span>` : ''}
                    </p>
                </div>
                <button class="btn ${isReady ? 'btn-primary' : 'btn-outline'}" ${btnState} onclick="openEvaluation('${comp.id}')" style="margin-top: 0.75rem; width: 100%; min-height: 44px; font-size: 0.85rem; border-radius: 12px;">
                    ${isReady ? '<i class="fa-solid fa-pen-to-square"></i> ' : '<i class="fa-solid fa-clock"></i> '}${btnText}
                </button>
            </div>
        `;
        container.appendChild(card);
    });

    setTimeout(() => {
        adjustLayoutPadding();
        updateLiveGradingStats();
    }, 50);
}

// 3. Open Evaluation Mode
async function openEvaluation(compId) {
    const comp = globalJudgeComps.find(c => c.id === compId);
    if (!comp) return;

    currentCompId = comp.id;
    currentMaxMark = comp.max_mark;

    const filterBtn = document.getElementById('filter-toggle-btn');
    if (filterBtn) filterBtn.style.display = 'none';
    const drawer = document.getElementById('filter-drawer');
    if (drawer) drawer.style.display = 'none';

    document.getElementById('dashboard-view').style.display = 'none';
    document.getElementById('evaluation-view').style.display = 'block';
    document.getElementById('global-nav').style.display = 'none';
    document.getElementById('eval-comp-name').innerText = comp.name;
    document.getElementById('eval-max-mark').innerText = currentMaxMark;
    window.scrollTo(0, 0); // Reset scroll position
    adjustLayoutPadding();

    const container = document.getElementById('participants-container');
    container.innerHTML = `<div style="text-align: center; padding: 3rem 1rem;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary); margin-bottom: 1rem;"></i><p style="color: var(--text-muted); font-weight: 600;">Loading participants...</p></div>`;

    let [regsResult, existingMarksResult] = await Promise.all([
        supabaseClient
            .from('participant_competitions')
            .select('participant_id, code_letter, is_leader, group_id, competitions(is_group)')
            .eq('competition_id', compId)
            .eq('is_present', true)
            .order('code_letter', { ascending: true }),
        supabaseClient
            .from('judgements')
            .select('participant_id, awarded_mark, feedback')
            .eq('competition_id', compId)
            .eq('judge_id', user.id)
            .not('participant_id', 'is', null)
    ]);

    const compObj = globalJudgeComps.find(c => String(c.id) === String(compId));
    const isGroupEvent = !!(compObj?.is_group || (regsResult.data || [])[0]?.competitions?.is_group);
    const rawRegistrations = regsResult.data || [];
    const registrations = (typeof window.festosFilterGroupRegistrationsForJudgement === 'function')
        ? window.festosFilterGroupRegistrationsForJudgement(rawRegistrations, isGroupEvent)
        : (isGroupEvent ? rawRegistrations.filter(r => r.is_leader) : rawRegistrations);
    const error = regsResult.error;

    const existingMarksMap = new Map();
    const existingFeedbackMap = new Map();
    if (existingMarksResult.data && existingMarksResult.data.length > 0) {
        existingMarksResult.data.forEach(m => {
            if (m.awarded_mark !== null && m.awarded_mark !== undefined) {
                existingMarksMap.set(String(m.participant_id), m.awarded_mark);
            }
            if (m.feedback) {
                existingFeedbackMap.set(String(m.participant_id), m.feedback);
            }
        });
    }

    container.innerHTML = '';

    if (error) {
        console.error(error);
        container.innerHTML = `<p style="color: #EF4444; text-align: center; font-weight: 600; padding: 2rem;">Error loading participants.</p>`;
        return;
    }

    if (!registrations || registrations.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem; background: var(--bg-surface); border-radius: var(--radius-lg); border: 2px dashed var(--border);">
                <i class="fa-solid fa-user-xmark" style="font-size: 2.5rem; color: #CBD5E1; margin-bottom: 0.75rem;"></i>
                <p style="color: var(--text-muted); font-size: 0.95rem; font-weight: 600;">No participants have been marked present yet.</p>
            </div>`;
        return;
    }

    registrations.forEach(reg => {
        const isGroupEvent = reg.competitions?.is_group;
        let roleBadge = '';
        if (isGroupEvent) {
            roleBadge = reg.is_leader 
                ? `<span style="background: var(--primary-light); color: var(--primary); font-size: 0.65rem; padding: 2px 6px; border-radius: 4px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; display: inline-block;">★ Leader &amp; Party</span>`
                : `<span style="background: #E2E8F0; color: #475569; font-size: 0.65rem; padding: 2px 6px; border-radius: 4px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; display: inline-block;">Party</span>`;
        }

        const prevMark = existingMarksMap.has(String(reg.participant_id)) ? existingMarksMap.get(String(reg.participant_id)) : '';
        const prevFeedback = existingFeedbackMap.has(String(reg.participant_id)) ? existingFeedbackMap.get(String(reg.participant_id)) : '';

        container.innerHTML += `
            <div class="participant-row" data-pid="${reg.participant_id}">
                <div class="participant-main">
                    <div class="participant-info">
                        <div class="code-letter">
                            ${reg.code_letter || '?'}
                        </div>
                        <div class="participant-meta">
                            <span class="participant-label">Participant</span>
                            <span class="participant-code">${reg.code_letter ? 'Code ' + reg.code_letter : 'Unknown'}</span>
                            ${roleBadge ? `<div style="margin-top: 2px;">${roleBadge}</div>` : ''}
                        </div>
                    </div>
                    <div class="mark-wrapper">
                        <input type="number" 
                               class="mark-input" 
                               placeholder="00.0" 
                               min="0" 
                               max="${currentMaxMark}" 
                               step="0.5" 
                               value="${prevMark !== '' ? prevMark : ''}"
                               inputmode="decimal"
                               oninput="validateMark(this, ${currentMaxMark}); updateLiveGradingStats();">
                        <div class="max-mark-divider"></div>
                        <span class="max-mark-label">${currentMaxMark}</span>
                    </div>
                </div>
                <textarea class="feedback-input" rows="2" placeholder="ADD CONSTRUCTIVE FEEDBACK (OPTIONAL)...">${prevFeedback}</textarea>
            </div>
        `;
    });
    setTimeout(() => {
        adjustLayoutPadding();
        updateLiveGradingStats();
    }, 50);

    if (evalSyncTimer) clearInterval(evalSyncTimer);
    evalSyncTimer = setInterval(() => {
        syncEvaluationParticipants(false);
    }, 10000);
}

// Live sync newly checked-in participants without disrupting typed marks
let evalSyncTimer = null;

async function syncEvaluationParticipants(manual = false) {
    if (!currentCompId) return;

    try {
        const { data: rawRegistrations, error } = await supabaseClient
            .from('participant_competitions')
            .select('participant_id, code_letter, is_leader, group_id, competitions(is_group)')
            .eq('competition_id', currentCompId)
            .eq('is_present', true)
            .order('code_letter', { ascending: true });

        if (error || !rawRegistrations) return;

        const compObj = globalJudgeComps.find(c => String(c.id) === String(currentCompId));
        const isGroupEvent = !!(compObj?.is_group || rawRegistrations[0]?.competitions?.is_group);
        const registrations = (typeof window.festosFilterGroupRegistrationsForJudgement === 'function')
            ? window.festosFilterGroupRegistrationsForJudgement(rawRegistrations, isGroupEvent)
            : (isGroupEvent ? rawRegistrations.filter(r => r.is_leader) : rawRegistrations);

        const container = document.getElementById('participants-container');
        if (!container) return;

        // Collect existing participant IDs in DOM
        const existingPids = new Set();
        container.querySelectorAll('.participant-row').forEach(row => {
            const pId = row.getAttribute('data-pid');
            if (pId) existingPids.add(String(pId));
        });

        let addedCount = 0;
        registrations.forEach(reg => {
            if (!existingPids.has(String(reg.participant_id))) {
                // If container has placeholder message, clear it
                if (existingPids.size === 0) {
                    container.innerHTML = '';
                }

                const regIsGroup = reg.competitions?.is_group;
                let roleBadge = '';
                if (regIsGroup) {
                    roleBadge = reg.is_leader 
                        ? `<span style="background: var(--primary-light); color: var(--primary); font-size: 0.65rem; padding: 2px 6px; border-radius: 4px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; display: inline-block;">★ Leader &amp; Party</span>`
                        : `<span style="background: #E2E8F0; color: #475569; font-size: 0.65rem; padding: 2px 6px; border-radius: 4px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; display: inline-block;">Party</span>`;
                }

                const newRow = document.createElement('div');
                newRow.className = 'participant-row';
                newRow.setAttribute('data-pid', reg.participant_id);
                newRow.style.animation = 'fadeIn 0.3s ease';
                newRow.innerHTML = `
                    <div class="participant-main">
                        <div class="participant-info">
                            <div class="code-letter">
                                ${reg.code_letter || '?'}
                            </div>
                            <div class="participant-meta">
                                <span class="participant-label">Participant</span>
                                <span class="participant-code">${reg.code_letter ? 'Code ' + reg.code_letter : 'Unknown'}</span>
                                ${roleBadge ? `<div style="margin-top: 2px;">${roleBadge}</div>` : ''}
                            </div>
                        </div>
                        <div class="mark-wrapper">
                            <input type="number" 
                                   class="mark-input" 
                                   placeholder="00.0" 
                                   min="0" 
                                   max="${currentMaxMark}" 
                                   step="0.5" 
                                   inputmode="decimal"
                                   oninput="validateMark(this, ${currentMaxMark}); updateLiveGradingStats();">
                            <div class="max-mark-divider"></div>
                            <span class="max-mark-label">${currentMaxMark}</span>
                        </div>
                    </div>
                    <textarea class="feedback-input" rows="2" placeholder="ADD CONSTRUCTIVE FEEDBACK (OPTIONAL)..."></textarea>
                `;
                container.appendChild(newRow);
                existingPids.add(String(reg.participant_id));
                addedCount++;
            }
        });

        if (addedCount > 0) {
            showToast(`${addedCount} new participant(s) added to evaluation!`, "info");
            adjustLayoutPadding();
        } else if (manual) {
            showToast("Participants list is up to date.", "info");
        }
    } catch (e) {
        console.warn("Error syncing evaluation participants:", e);
    }
}
window.syncEvaluationParticipants = syncEvaluationParticipants;

// 4. Validate Input Live
function validateMark(input, max) {
    let val = parseFloat(input.value);
    if (val > max) input.value = max;
    if (val < 0) input.value = 0;
}

// 5. Submit Judgement
async function submitJudgement() {
    const rows = document.querySelectorAll('.participant-row');
    if (rows.length === 0) return;

    const marksData = [];
    let isValid = true;

    rows.forEach(row => {
        const pId = row.getAttribute('data-pid');
        const markInput = row.querySelector('.mark-input').value;
        const feedbackInput = row.querySelector('.feedback-input').value.trim();
        
        if (markInput === '') {
            isValid = false;
            row.style.borderColor = '#EF4444'; 
        } else {
            row.style.borderColor = 'var(--border)';
        }

        marksData.push({
            competition_id: currentCompId,
            judge_id: user.id,
            participant_id: pId,
            awarded_mark: parseFloat(markInput),
            feedback: feedbackInput || null
        });
    });

    if (!isValid) {
        showToast("Please enter marks for all participants before submitting.", "error");
        return;
    }

    const btn = document.getElementById('submit-btn');
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Submitting...`;

    const payload = window.festosWithFest ? window.festosWithFest(marksData) : marksData;
    const { error } = await supabaseClient
        .from('judgements')
        .upsert(payload, { onConflict: 'competition_id,judge_id,participant_id' });

    if (error) {
        showToast('Error submitting marks: ' + error.message, "error");
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Final Marks';
    } else {
        try {
            // Check if all assigned judges have submitted marks for this competition
            const { data: allJudgeRecords } = await supabaseClient
                .from('judgements')
                .select('judge_id, awarded_mark, participant_id')
                .eq('competition_id', currentCompId);

            const compObj = globalJudgeComps.find(c => c.id === currentCompId);
            const isOffstage = compObj ? isCompOffstage(compObj) : false;
            const isAdmin = (user.role === 'master_admin' || user.role === 'admin' || user.role === 'super_admin');

            // Pre-assigned judges explicitly created by manager (participant_id is null)
            const preAssignedJudgeIds = [...new Set((allJudgeRecords || [])
                .filter(j => j.judge_id && j.participant_id === null)
                .map(j => String(j.judge_id)))];

            const marksRecords = (allJudgeRecords || []).filter(j => j.awarded_mark !== null && j.awarded_mark !== undefined && j.participant_id);

            // Verify if all pre-assigned judges have submitted marks for all participants in rows
            const allAssignedDone = preAssignedJudgeIds.length > 0 && preAssignedJudgeIds.every(judgeId => {
                return Array.from(rows).every(row => {
                    const pId = row.getAttribute('data-pid');
                    return marksRecords.some(m => String(m.judge_id) === String(judgeId) && String(m.participant_id) === String(pId));
                });
            });

            // Verify if current submitting judge has entered marks for all participants in rows
            const currentJudgeDone = Array.from(rows).every(row => {
                const pId = row.getAttribute('data-pid');
                return marksRecords.some(m => String(m.judge_id) === String(user.id) && String(m.participant_id) === String(pId));
            });

            // Evaluation is complete if:
            // 1. Admin direct valuation (admin holds top authority)
            // 2. Offstage competition evaluated by judge/admin
            // 3. Single judge assignment (or self-assigned / substitute judge)
            // 4. All pre-assigned judges have completed valuation
            const isValuationComplete = isAdmin 
                || (isOffstage && currentJudgeDone)
                || preAssignedJudgeIds.length <= 1 
                || allAssignedDone;

            if (isValuationComplete) {
                const { error: compUpdateErr } = await supabaseClient
                    .from('competitions')
                    .update({ status: 'judgement_complete', updated_at: new Date().toISOString() })
                    .eq('id', currentCompId);

                if (compUpdateErr) {
                    console.error("Error updating competition to judgement_complete:", compUpdateErr);
                }
                showToast('Marks submitted successfully! Valuation complete, sent to Manager.', "success");
            } else {
                showToast('Your marks have been submitted successfully! Waiting for remaining judges to complete valuation.', "success");
            }
        } catch(e) { console.warn(e); }
        closeEvaluation();
        loadDashboard(); 
    }
}

function closeEvaluation() {
    if (evalSyncTimer) {
        clearInterval(evalSyncTimer);
        evalSyncTimer = null;
    }
    const filterBtn = document.getElementById('filter-toggle-btn');
    if (filterBtn) filterBtn.style.display = 'inline-flex';

    document.getElementById('evaluation-view').style.display = 'none';
    document.getElementById('dashboard-view').style.display = 'block';
    document.getElementById('global-nav').style.display = 'flex';
    currentCompId = null;
    const btn = document.getElementById('submit-btn');
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Final Marks';
    window.scrollTo(0, 0);
    adjustLayoutPadding();
}

// --- MODAL & AUTH UTILITIES ---
function openConfirmModal(title, text, confirmCallback) {
    document.getElementById('confirmModalTitle').innerText = title;
    document.getElementById('confirmModalText').innerText = text;
    
    const confirmBtn = document.getElementById('confirmModalBtn');
    confirmBtn.onclick = () => {
        closeConfirmModal();
        if (confirmCallback) confirmCallback();
    };
    
    document.getElementById('confirmModal').style.display = 'flex';
}

function closeConfirmModal() {
    document.getElementById('confirmModal').style.display = 'none';
}

function logout() {
    openConfirmModal("Sign Out", "Are you sure you want to securely log out of the judge portal?", () => {
        localStorage.removeItem('festUser');
        window.location.href = 'index.html';
    });
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return alert(message); // Fallback

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icon = type === 'success' ? '<i class="fa-solid fa-circle-check" style="color:var(--success); font-size:1.25rem;"></i>' 
                                    : '<i class="fa-solid fa-circle-exclamation" style="color:var(--danger); font-size:1.25rem;"></i>';
    toast.innerHTML = `${icon} <span style="font-weight:600;">${message}</span>`;
    
    container.appendChild(toast);
    setTimeout(() => { 
        toast.style.animation = 'fadeOut 0.3s forwards'; 
        setTimeout(() => toast.remove(), 300); 
    }, 3000);
}

// ==========================================
// UNIFIED GLOBAL BRANDING ENGINE
// ==========================================

document.addEventListener("DOMContentLoaded", () => {
    fetchAndApplyBranding();
});

async function fetchAndApplyBranding() {
    try {
        const festId = window.festosAuth ? window.festosAuth.getCurrentFestId() : null;
        let val = window.festosGetSetting ? await window.festosGetSetting('system_branding', festId) : null;
        if (!val && festId && typeof supabaseClient !== 'undefined') {
            const { data: fData } = await supabaseClient.from('fests').select('name, logo').eq('id', festId).maybeSingle();
            if (fData && (fData.name || fData.logo)) {
                val = { fest_name: fData.name, fest_logo: fData.logo, display_mode: fData.logo ? 'both' : 'name' };
            }
        }
        if (val) applyGlobalBranding(val);
    } catch (e) {
        console.warn("Could not fetch global branding:", e.message);
    }
}

function applyGlobalBranding(brandingData) {
    if (!brandingData) return;
    const validName = brandingData.fest_name && brandingData.fest_name.trim() !== '';
    const rawLogo = brandingData.fest_logo && brandingData.fest_logo.trim() !== '' ? brandingData.fest_logo.trim() : '';
    const validLogo = rawLogo !== '' && rawLogo !== 'festos-logo.svg' && rawLogo !== '/festos-logo.svg';
    const displayMode = brandingData.display_mode || 'both'; // 'both', 'logo', 'name'
    
    // 1. Update Document Title dynamically
    const festName = validName ? brandingData.fest_name : 'Festival';
    const titleParts = document.title.split('|');
    const pageContext = titleParts.length > 1 ? titleParts[1].trim() : 'Portal';
    document.title = `${festName} | ${pageContext}`;

    // 2. Global Favicon Injection (Instantly updates across all pages)
    if (validLogo) {
        let iconLinks = document.querySelectorAll("link[rel~='icon']");
        if (iconLinks.length === 0) {
            let newIcon = document.createElement('link');
            newIcon.rel = 'icon';
            document.head.appendChild(newIcon);
            iconLinks = [newIcon];
        }
        iconLinks.forEach(link => link.href = brandingData.fest_logo);
    }

    // 3. UI Header Updates
    const brandContainers = document.querySelectorAll('.brand, .navbar-brand, .logo-text');
    brandContainers.forEach(container => {
        let html = '';
        const showLogo = validLogo && (displayMode === 'both' || displayMode === 'logo');
        const showName = (displayMode === 'both' || displayMode === 'name') || (!validLogo && displayMode === 'logo');
        
        if (showLogo) {
            html += `<img src="${brandingData.fest_logo}" alt="Logo" style="height: 32px; width: auto; max-width: 150px; object-fit: contain; border-radius: 6px; margin-right: ${showName ? '10px' : '0'}; display: inline-block; vertical-align: middle;">`;
        } else if (!validLogo && displayMode !== 'name') {
            html += `<i class="fa-solid fa-bolt" style="color: var(--primary); margin-right: 8px;"></i>`;
        }
        
        // Dynamic Text
        if (showName) {
            html += `<span style="letter-spacing: -0.5px;">${validName ? brandingData.fest_name : 'FestOS'}</span>`;
        }
        
        container.innerHTML = html;
        container.style.display = 'flex';
        container.style.alignItems = 'center';
        
        // Centering logic for specific screens
        if (window.location.pathname.includes('scan') || window.location.pathname.includes('login')) {
            container.style.justifyContent = 'center';
        }
    });

    // Store globally for PDF Generators
    if (typeof window !== 'undefined') window.systemBranding = brandingData;
}

// --- TOUCH-FRIENDLY STEPPER & LIVE STATS LOGIC ---
function stepJudgeMark(btn, delta, maxMark) {
    const wrapper = btn.closest('.mark-stepper-wrap');
    const input = wrapper ? wrapper.querySelector('.mark-input') : null;
    if (!input) return;
    let val = parseFloat(input.value);
    if (isNaN(val)) val = 0;
    val = Math.max(0, Math.min(maxMark, Math.round((val + delta) * 10) / 10));
    input.value = val > 0 ? (val % 1 === 0 ? val.toString() : val.toFixed(1)) : '0';
    validateMark(input, maxMark);
    updateLiveGradingStats();
}

function updateLiveGradingStats() {
    const inputs = document.querySelectorAll('#participants-container .mark-input');
    const badge = document.getElementById('grading-count-num');
    if (!badge || inputs.length === 0) return;

    let graded = 0;
    inputs.forEach(inp => {
        if (inp.value && !isNaN(parseFloat(inp.value)) && parseFloat(inp.value) >= 0) {
            graded++;
        }
    });
    badge.innerText = `${graded}/${inputs.length}`;
}

function toggleDarkHallMode() {
    if (window.festosDarkMode && typeof window.festosDarkMode.toggle === 'function') {
        return window.festosDarkMode.toggle();
    }
    const isDark = document.body.classList.toggle('dark-hall-mode');
    const btn = document.getElementById('dark-hall-btn');
    if (btn) {
        btn.innerHTML = isDark ? '<i class="fa-solid fa-sun" style="color: #F59E0B;"></i>' : '<i class="fa-solid fa-moon"></i>';
    }
    try {
        localStorage.setItem('festos_judge_dark_mode', isDark ? 'true' : 'false');
        localStorage.setItem('festos_dark_mode', isDark ? 'true' : 'false');
    } catch(e) {}
    return isDark;
}

if (typeof localStorage !== 'undefined' && localStorage.getItem('festos_judge_dark_mode') === 'true') {
    document.addEventListener('DOMContentLoaded', () => {
        document.body.classList.add('dark-hall-mode');
        const btn = document.getElementById('dark-hall-btn');
        if (btn) btn.innerHTML = '<i class="fa-solid fa-sun" style="color: #F59E0B;"></i>';
    });
}

// Boot up
initializeApp();
