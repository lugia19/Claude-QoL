// popup.js - the toolbar icon's popup: the same Extension settings as the gear on claude.ai
// (content/isolated/extension-settings.js). The settings live in claude.ai-origin storage, which an
// extension page can't open, so everything goes through the active claude.ai tab's content script:
// QOL_SETTINGS_GET for the values and labels, QOL_SETTINGS_SAVE to save them (the tab then reloads).
'use strict';

const CLAUDE_URL = 'https://claude.ai/';
const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
	const node = Object.assign(document.createElement(tag), props);
	node.append(...children);
	return node;
}

function switchRow(label, hint, checked) {
	const input = el('input', { type: 'checkbox', checked, role: 'switch' });
	const text = el('span', { className: 'text', textContent: label }, hint ? [el('span', { className: 'hint', textContent: hint })] : []);
	const row = el('label', { className: 'row' }, [el('span', { className: 'switch' }, [input, el('span')]), text]);
	return { row, input };
}

function showStatus(message, button) {
	const content = $('content');
	content.replaceChildren(el('p', { className: 'status', textContent: message }));
	if (button) content.append(el('button', { type: 'button', className: 'primary', textContent: button.label, onclick: button.onClick }));
}

function render(tab, settings) {
	const content = $('content');
	content.replaceChildren();
	$('title').textContent = settings.labels.title;
	$('logs').textContent = settings.labels.logs;
	$('kofi-image').alt = settings.labels.kofi;

	const language = el('select', {}, settings.languages.map(o => el('option', { value: o.value, textContent: o.label, selected: o.value === settings.language })));
	content.append(el('h2', { textContent: settings.labels.language }), language);

	const toggles = settings.toggles.map(t => ({ key: t.key, before: t.value, ...switchRow(t.label, t.hint, t.value) }));
	content.append(el('div', { className: 'toggles' }, toggles.map(t => t.row)));

	let sidebar = [];
	if (settings.sidebar.length) {
		sidebar = settings.sidebar.map(item => ({ key: item.key, before: item.shown, ...switchRow(item.label, '', item.shown) }));
		content.append(
			el('h2', { textContent: settings.labels.sidebar }),
			el('p', { className: 'status', textContent: settings.labels.sidebarHint }),
			el('div', { className: 'compact' }, sidebar.map(item => item.row)),
		);
	}

	const save = el('button', { type: 'button', className: 'primary', textContent: settings.labels.save, disabled: true });
	const dirty = () => language.value !== settings.language
		|| toggles.some(t => t.input.checked !== t.before) || sidebar.some(item => item.input.checked !== item.before);
	content.addEventListener('change', () => { save.disabled = !dirty(); });
	save.onclick = async () => {
		save.disabled = true;
		await chrome.tabs.sendMessage(tab.id, {
			type: 'QOL_SETTINGS_SAVE',
			values: {
				language: language.value,
				toggles: Object.fromEntries(toggles.map(t => [t.key, t.input.checked])),
				hiddenSidebar: sidebar.filter(item => !item.input.checked).map(item => item.key),
			},
		}).catch(() => {});
		window.close();
	};
	$('actions').replaceChildren(save);
}

async function init() {
	$('kofi').href = KOFI_URL;
	$('kofi-image').src = chrome.runtime.getURL(CARD_ASSETS.kofi);
	$('kofi-image').alt = localize('shared.notif.kofi_alt');
	$('title').textContent = localize('shared.extension_settings');
	$('logs').textContent = localize('shared.view_debug_logs');
	$('logs').onclick = () => {
		chrome.tabs.create({ url: chrome.runtime.getURL(`common/log/viewer.html?lang=${encodeURIComponent(currentLocale())}`) });
		window.close();
	};

	// The active tab when it's claude.ai, else the claude.ai tab used last: the settings are the same in
	// every claude.ai tab of an account, and on Firefox for Android the popup is a tab of its own.
	let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
	if (!tab?.url?.startsWith(CLAUDE_URL)) {
		const claudeTabs = await chrome.tabs.query({ url: `${CLAUDE_URL}*` });
		tab = claudeTabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
	}
	if (!tab?.url?.startsWith(CLAUDE_URL)) {
		showStatus(localize('popup.open_claude'), {
			label: localize('popup.open_claude_button'),
			onClick: () => { chrome.tabs.create({ url: CLAUDE_URL }); window.close(); },
		});
		return;
	}

	let settings = null;
	try {
		settings = await chrome.tabs.sendMessage(tab.id, { type: 'QOL_SETTINGS_GET' });
	} catch {
		// No content script answering: a tab loaded before the extension, or still loading.
	}
	if (!settings || settings.error) {
		showStatus(localize('popup.reload_tab'), {
			label: localize('popup.reload_button'),
			onClick: () => { chrome.tabs.reload(tab.id); window.close(); },
		});
		return;
	}
	pinLocale(settings.locale);
	render(tab, settings);
}

init();
