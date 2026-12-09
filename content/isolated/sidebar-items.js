// sidebar-items.js
// Hides the sidebar nav links the user turned off in the "Extension settings" gear modal
// (extension-settings.js), issue #126. Links are keyed by their path, not claude.ai's localized text,
// and the modal's list is read from the live sidebar, so links we've never seen (region-only ones
// like Personal Finance) are covered too. Hidden by a stylesheet, so rows React remounts stay hidden.

// [{ key, label }] for every nav link in the sidebar right now, in order.
const listSidebarItems = (function () {
	'use strict';
	const log = createLogger('SidebarItems');

	const SIDEBAR_NAV = '.dframe-nav-scroll';

	function itemKey(link) {
		return link.getAttribute('href').split(/[?#]/)[0];
	}

	// The link's first piece of text, which leaves out a shortcut hint ("New" + "Ctrl+Shift+O") and a
	// "Beta" badge. Read from text nodes, as innerText is empty for a row that's hidden; icons can be
	// font glyphs, so their text is skipped.
	function itemLabel(link) {
		const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const text = node.data.trim();
			if (text && !node.parentElement.closest('[data-cds="Icon"], [aria-hidden="true"]')) return text;
		}
		return itemKey(link);
	}

	function listSidebarItems() {
		const nav = document.querySelector(SIDEBAR_NAV);
		if (!nav) return [];
		const items = [];
		for (const row of nav.children) {
			// A nav row is the link itself (New) or a wrapper around it. Search is a button: not offered.
			const link = row.matches('a[href]') ? row : row.querySelector(':scope > a[href]');
			if (!link) continue;
			const key = itemKey(link);
			if (!items.some(item => item.key === key)) items.push({ key, label: itemLabel(link) });
		}
		return items;
	}

	const style = document.createElement('style');

	function apply(hidden) {
		style.textContent = hidden.map(path => {
			const href = CSS.escape(path);
			const link = `a[href="${href}"], a[href^="${href}?"]`;
			return `${SIDEBAR_NAV} > :is(${link}, :has(> :is(${link}))) { display: none !important; }`;
		}).join('\n');
		if (hidden.length) log('hiding', hidden);
	}

	(async () => {
		document.head.appendChild(style);
		apply(await settingsRegistry.get(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS));
		settingsRegistry.onChange(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS, value => apply(value ?? []));
	})();

	return listSidebarItems;
})();
