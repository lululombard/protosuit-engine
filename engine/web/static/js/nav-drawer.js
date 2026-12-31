// Nav Drawer - shared page-to-page navigation (hamburger menu), injected on every page.

const NAV_PAGES = [
    { href: '/', label: 'Dashboard' },
    { href: '/bluetooth', label: 'Bluetooth' },
    { href: '/networking', label: 'Network' },
    { href: '/cast', label: 'Cast' },
    { href: '/controller', label: 'Controller' },
];

function buildNavDrawer() {
    const toggle = document.createElement('button');
    toggle.id = 'navDrawerToggle';
    toggle.className = 'nav-drawer-toggle';
    toggle.setAttribute('aria-label', 'Menu');
    toggle.textContent = '☰';

    const overlay = document.createElement('div');
    overlay.id = 'navDrawerOverlay';
    overlay.className = 'nav-drawer-overlay';

    const drawer = document.createElement('nav');
    drawer.id = 'navDrawer';
    drawer.className = 'nav-drawer';

    const currentPath = window.location.pathname;
    const links = NAV_PAGES.map(page => {
        const isActive = page.href === '/' ? currentPath === '/' : currentPath.startsWith(page.href);
        return `<a href="${page.href}" class="nav-drawer-link${isActive ? ' active' : ''}">${page.label}</a>`;
    }).join('');
    drawer.innerHTML = `<h3 class="nav-drawer-title">Protosuit</h3>${links}`;

    document.body.prepend(overlay);
    document.body.prepend(drawer);
    document.body.prepend(toggle);

    function openDrawer() {
        drawer.classList.add('open');
        overlay.classList.add('open');
    }
    function closeDrawer() {
        drawer.classList.remove('open');
        overlay.classList.remove('open');
    }

    toggle.addEventListener('click', () => {
        drawer.classList.contains('open') ? closeDrawer() : openDrawer();
    });
    overlay.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeDrawer();
    });
}

document.addEventListener('DOMContentLoaded', buildNavDrawer);
