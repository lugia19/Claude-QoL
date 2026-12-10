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
})();
