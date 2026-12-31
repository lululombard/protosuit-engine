// View Mode - mobile/desktop layout switching (independent of viewport width)
//
// Mobile layout is applied automatically below 768px. A user override, stored in
// localStorage, lets the visitor force either layout regardless of viewport size —
// this is what makes "Desktop View" a reliable fallback on a phone.

const VIEW_MODE_KEY = 'viewMode';
const MOBILE_BREAKPOINT = '(max-width: 768px)';

function getViewModeOverride() {
    return localStorage.getItem(VIEW_MODE_KEY); // 'mobile' | 'desktop' | null
}

function computeViewMode() {
    const override = getViewModeOverride();
    if (override === 'mobile' || override === 'desktop') return override;
    return window.matchMedia(MOBILE_BREAKPOINT).matches ? 'mobile' : 'desktop';
}

function applyViewMode() {
    const mode = computeViewMode();
    document.body.classList.toggle('mobile-view', mode === 'mobile');

    const toggleBtn = document.getElementById('viewModeToggle');
    if (toggleBtn) {
        toggleBtn.textContent = mode === 'mobile' ? '🖥 Desktop View' : '📱 Mobile View';
    }
}

function toggleViewMode() {
    const nextMode = computeViewMode() === 'mobile' ? 'desktop' : 'mobile';
    localStorage.setItem(VIEW_MODE_KEY, nextMode);
    applyViewMode();
}
window.toggleViewMode = toggleViewMode;

// Re-evaluate on resize/orientation change, but only while there's no explicit override
window.matchMedia(MOBILE_BREAKPOINT).addEventListener('change', () => {
    if (!getViewModeOverride()) applyViewMode();
});

// --- Dashboard mobile tab bar (index.html only — no-op elsewhere) ---

const DASHBOARD_TAB_KEY = 'dashboardTab';

function initDashboardTabs() {
    const tabBar = document.getElementById('mobileTabBar');
    if (!tabBar) return;

    const tabButtons = Array.from(tabBar.querySelectorAll('[data-tab-target]'));
    const panels = Array.from(document.querySelectorAll('.panel[data-tab]'));

    function currentTab() {
        const saved = sessionStorage.getItem(DASHBOARD_TAB_KEY);
        return tabButtons.some(b => b.dataset.tabTarget === saved) ? saved : tabButtons[0].dataset.tabTarget;
    }

    // Desktop view always shows every panel (current/original behavior).
    // Mobile view shows only the active tab's panels.
    function syncVisibility() {
        const isMobile = document.body.classList.contains('mobile-view');
        const activeTab = currentTab();
        panels.forEach(panel => {
            panel.style.display = (!isMobile || panel.dataset.tab === activeTab) ? '' : 'none';
        });
        tabButtons.forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tabTarget === activeTab);
        });

        // MQTT rate monitor is only relevant on the System tab on mobile — keeps
        // Control/Media screens uncluttered. Always visible on desktop (unchanged).
        const mqttRate = document.getElementById('mqttRate');
        if (mqttRate) {
            mqttRate.style.display = (!isMobile || activeTab === 'system') ? '' : 'none';
        }
    }

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            sessionStorage.setItem(DASHBOARD_TAB_KEY, btn.dataset.tabTarget);
            syncVisibility();
        });
    });

    syncVisibility();

    // Re-sync whenever the mobile/desktop view mode changes (toggle click or resize)
    const observer = new MutationObserver(syncVisibility);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
}

// --- Collapsible panels (mobile only) — tap a panel's header to fold it away ---

function initPanelCollapse() {
    document.querySelectorAll('.panel[data-tab] > h2').forEach(h2 => {
        h2.addEventListener('click', () => {
            if (!document.body.classList.contains('mobile-view')) return;
            h2.parentElement.classList.toggle('collapsed');
        });
    });
}

document.addEventListener('DOMContentLoaded', () => {
    applyViewMode();
    initDashboardTabs();
    initPanelCollapse();

    // Slider Physics is advanced/rarely-needed — start collapsed on mobile only,
    // same as before (expanded) on desktop. Only set on load, never re-forced later,
    // so a manual expand/collapse survives resizes and view-mode toggles.
    const physicsDetails = document.querySelector('.physics-details');
    if (physicsDetails) {
        physicsDetails.open = computeViewMode() !== 'mobile';
    }
});
