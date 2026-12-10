// model-keeper.js (MAIN world, document_start, after bard-host.js)
// Keeps a chat on Sonnet 4.6 (one of the extra models, extra-models.js). The server moves such a
// chat to Sonnet 5.5 when a follow-up turn starts (issue #129; Opus 4.5 and Haiku 4.5 are left
// alone), unless that turn comes with the chat's thinking or effort setting: in the send's own
// settings_update, or in an update_conversation_settings since the previous turn. The values the
// chat already has are enough. So this adds them to every follow-up send. Measured 2026-12-10 with
// throwaway chats; changing the model away and back (set_conversation_model) does not help.
//
// The chat's model and settings come from its StreamTimeline. A creating send (the only send the
// page puts a model on) needs nothing.
//
// Legacy accounts (free plans; /completion instead of the RPCs) lose the model differently: the
// first reply comes from Sonnet 4.6, but the conversation is stored as Sonnet 5.5, so the page shows
// and sends that from then on. The server still answers a follow-up on the model its request names.
// So the chats the page last sent on Sonnet 4.6 are remembered (localStorage), and their model is
// put back in the conversation GETs the page reads; the page then keeps showing and sending it. A
// send on any other model (the user picked one) forgets the chat.
(function () {
	'use strict';

	const log = createLogger('ModelKeeper');

	const KEPT_MODELS = new Set(['claude-sonnet-4-6']);

	const chats = new Map(); // conversation id -> { model, thinking, effort }, as last seen on its stream

	QolBardHost.observe(function trackModelAndSettings(event, ctx) {
		const conversation = event.update?.conversation;
		if (!conversation || !ctx.conversationId) return;
		const chat = chats.get(ctx.conversationId) ?? {};
		if (conversation.model?.identifier) chat.model = conversation.model.identifier;
		if (conversation.settings?.thinking_mode_token) chat.thinking = conversation.settings.thinking_mode_token;
		if (conversation.settings?.effort_level_token) chat.effort = conversation.settings.effort_level_token;
		chats.set(ctx.conversationId, chat);
	}, { label: 'model-keeper' });

	QolBardHost.onSend(function keepModelOnSend(send, ctx) {
		const chat = chats.get(ctx.conversationId);
		if (send.model?.identifier || !chat || !KEPT_MODELS.has(chat.model)) return false;
		if (!chat.thinking && !chat.effort) {
			log.warn(`no settings known for ${ctx.conversationId}: it may leave ${chat.model}`);
			return false;
		}
		// The page's own values win, if it ever sends some here.
		const settings = ((send.settings_update ??= {}).settings ??= {});
		if (chat.thinking) settings.thinking_mode_token ??= chat.thinking;
		if (chat.effort) settings.effort_level_token ??= chat.effort;
		log(`added the settings of ${ctx.conversationId} to its send, to keep it on ${chat.model}`);
		return true;
	}, { label: 'model-keeper' });

	// ======== legacy accounts ========

	const LEGACY_KEY = 'claude_qol_kept_models'; // { conversation id: model }, oldest first
	const LEGACY_MAX = 200;

	function readKept() {
		try {
			return JSON.parse(localStorage.getItem(LEGACY_KEY)) || {};
		} catch (e) {
			return {};
		}
	}

	// model: the kept model the page just sent this chat on, or null to forget the chat.
	function setKept(conversationId, model) {
		const kept = readKept();
		if ((kept[conversationId] ?? null) === model) return;
		delete kept[conversationId];
		if (model) kept[conversationId] = model;
		const entries = Object.entries(kept).slice(-LEGACY_MAX);
		try {
			localStorage.setItem(LEGACY_KEY, JSON.stringify(Object.fromEntries(entries)));
		} catch (e) { /* storage unavailable: the chat is not kept */ }
	}

	async function noteLegacySend(conversationId, init) {
		try {
			const model = (await ClaudeExtNet.readJsonRequestBody(init))?.model;
			if (model) setKept(conversationId, KEPT_MODELS.has(model) ? model : null);
		} catch (e) {
			log.warn('could not read a completion request:', e);
		}
	}

	async function withKeptModel(response, conversationId, model) {
		if (!response.ok) return response;
		try {
			const data = await response.clone().json();
			if (!data?.model || data.model === model) return response;
			data.model = model;
			return ClaudeExtNet.jsonResponse(response, data);
		} catch (e) {
			log.warn(`could not put ${model} back on ${conversationId}:`, e);
			return response;
		}
	}

	const previousFetch = window.fetch;
	window.fetch = async function (input, init) {
		const url = ClaudeExtNet.getFetchUrl(input);
		const { conversationId } = ClaudeExtNet.getApiIds(url);
		if (!conversationId) return previousFetch.apply(this, arguments);
		const method = ClaudeExtNet.getFetchMethod(input, init);
		if (method === 'POST' && ClaudeExtNet.isCompletionUrl(url, { retry: true }) && init?.body != null) {
			await noteLegacySend(conversationId, init);
		} else if (method === 'GET' && new URL(url).pathname.endsWith(`/chat_conversations/${conversationId}`)) {
			const model = readKept()[conversationId];
			if (model) return withKeptModel(await previousFetch.apply(this, arguments), conversationId, model);
		}
		return previousFetch.apply(this, arguments);
	};
})();
