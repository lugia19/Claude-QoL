// background.js
// Also the only writer of the debug log (common/log/logger.js): content scripts send it their entries.
if (typeof importScripts === 'function') importScripts('common/log/logger.js'); // Firefox lists it in the manifest
configureLogger({ app: 'qol', prefix: '[QoL]', role: 'background' });

// The toolbar icon opens Extension settings (extension-settings.js): in the current tab when it's
// claude.ai, else in a new claude.ai tab. Also the fallback for a claude.ai tab whose page was loaded
// before the extension, which has no content script to answer.
if (chrome.action) {
	chrome.action.onClicked.addListener(async (tab) => {
		if (tab?.id !== undefined && /^https:\/\/claude\.ai\//.test(tab.url ?? '')) {
			try {
				await chrome.tabs.sendMessage(tab.id, { type: 'QOL_OPEN_SETTINGS' });
				return;
			} catch {
				// No content script in that tab: fall through.
			}
		}
		chrome.tabs.create({ url: 'https://claude.ai/new#qol-settings' });
	});
}
