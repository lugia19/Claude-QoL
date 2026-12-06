// sidebar-items.js
// Hides the sidebar's nav links the user doesn't want (Projects, Artifacts, Code, region-only ones
// like Personal Finance...), issue #126. Each link row is a direct child of the sidebar's nav scroll
// area, either the link itself (New) or a wrapper around it; rows are keyed by the link's path, so
// nothing depends on claude.ai's localized text, and the list in the "Extension settings" gear modal
// (extension-settings.js) is read from the live sidebar, so links we've never seen are covered too.
// Search is a button with no link: not offered.
//
// Applied by a stylesheet, so rows React remounts stay hidden.

const SIDEBAR_NAV = '.dframe-nav-scroll';

// The link a nav row holds, or null for anything that isn't one (Search, the chat lists, the tracker).
function sidebarRowLink(row) {
	return row.matches('a[href]') ? row : row.querySelector(':scope > a[href]');
}

function sidebarItemKey(link) {
	return link.getAttribute('href').split(/[?#]/)[0];
}

// The row's label: its first piece of text, which leaves out a shortcut hint ("New" + "Ctrl+Shift+O")
// and a "Beta" badge. Read from text nodes, as innerText is empty for a row that's hidden; icons
// can be font glyphs, so their text is skipped.
function sidebarItemLabel(link) {
	const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const text = node.data.trim();
		if (text && !node.parentElement.closest('[data-cds="Icon"], [aria-hidden="true"]')) return text;
	}
	return sidebarItemKey(link);
}

// [{ key, label }] for every nav link in the sidebar right now, in order.
function listSidebarItems() {
	const nav = document.querySelector(SIDEBAR_NAV);
	if (!nav) return [];
	const items = [];
	for (const row of nav.children) {
		const link = sidebarRowLink(row);
		if (!link) continue;
		const key = sidebarItemKey(link);
		if (!items.some(item => item.key === key)) items.push({ key, label: sidebarItemLabel(link) });
	}
	return items;
}

(function () {
	'use strict';
	const log = createLogger('SidebarItems');

	const style = document.createElement('style');
	style.id = 'qol-sidebar-items';

	function apply(hidden) {
		const paths = (Array.isArray(hidden) ? hidden : []).filter(p => typeof p === 'string' && p.startsWith('/'));
		style.textContent = paths.map(p => {
			const href = CSS.escape(p);
			const link = `a[href="${href}"], a[href^="${href}?"]`;
			return `${SIDEBAR_NAV} > :is(${link}), ${SIDEBAR_NAV} > :has(> :is(${link})) { display: none !important; }`;
		}).join('\n');
		if (paths.length) log('hiding', paths);
	}

	async function initialize() {
		document.head.appendChild(style);
		apply(await settingsRegistry.get(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS));
		settingsRegistry.onChange(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS, apply);
	}

	initialize();
})();
