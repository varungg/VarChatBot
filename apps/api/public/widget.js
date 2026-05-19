(function () {
  'use strict';

  // ── Configuration ─────────────────────────────────────────
  const SCRIPT = document.currentScript;
  const API_URL = SCRIPT?.getAttribute('data-api') || '';
  const SHOP_DOMAIN = SCRIPT?.getAttribute('data-shop') || '';
  const POSITION = SCRIPT?.getAttribute('data-position') || 'bottom-right';
  const PRIMARY_COLOR = SCRIPT?.getAttribute('data-color') || '#2563eb';
  const BOT_NAME = SCRIPT?.getAttribute('data-name') || 'Chat with us';
  const GREETING = SCRIPT?.getAttribute('data-greeting') || 'Hi! How can we help you today?';

  if (!API_URL || !SHOP_DOMAIN) {
    console.error('[VarChatBot] Missing data-api or data-shop attribute on script tag.');
    return;
  }

  // ── State ─────────────────────────────────────────────────
  let isOpen = false;
  let sessionId = localStorage.getItem('vcb_session') || crypto.randomUUID();
  localStorage.setItem('vcb_session', sessionId);
  let messages = [];
  let isLoading = false;

  // ── Styles ────────────────────────────────────────────────
  const STYLES = `
    #vcb-widget * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }

    #vcb-bubble {
      position: fixed;
      ${POSITION.includes('right') ? 'right: 20px;' : 'left: 20px;'}
      bottom: 20px;
      width: 60px; height: 60px;
      border-radius: 50%;
      background: ${PRIMARY_COLOR};
      color: #fff;
      border: none;
      cursor: pointer;
      box-shadow: 0 4px 16px rgba(0,0,0,0.2);
      display: flex; align-items: center; justify-content: center;
      z-index: 999999;
      transition: transform 0.2s, box-shadow 0.2s;
    }
    #vcb-bubble:hover { transform: scale(1.08); box-shadow: 0 6px 24px rgba(0,0,0,0.25); }
    #vcb-bubble svg { width: 28px; height: 28px; }

    #vcb-window {
      position: fixed;
      ${POSITION.includes('right') ? 'right: 20px;' : 'left: 20px;'}
      bottom: 90px;
      width: 380px;
      height: 520px;
      border-radius: 16px;
      background: #fff;
      box-shadow: 0 8px 40px rgba(0,0,0,0.15);
      z-index: 999999;
      display: none;
      flex-direction: column;
      overflow: hidden;
      border: 1px solid #e5e7eb;
    }
    #vcb-window.vcb-open { display: flex; }

    #vcb-header {
      background: ${PRIMARY_COLOR};
      color: #fff;
      padding: 16px;
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }
    #vcb-header-avatar {
      width: 36px; height: 36px; border-radius: 50%;
      background: rgba(255,255,255,0.2);
      display: flex; align-items: center; justify-content: center;
    }
    #vcb-header-avatar svg { width: 20px; height: 20px; }
    #vcb-header-info h3 { font-size: 14px; font-weight: 600; }
    #vcb-header-info p { font-size: 11px; opacity: 0.85; }
    #vcb-close {
      margin-left: auto; background: none; border: none; color: #fff;
      cursor: pointer; padding: 4px; border-radius: 6px;
    }
    #vcb-close:hover { background: rgba(255,255,255,0.15); }
    #vcb-close svg { width: 18px; height: 18px; }

    #vcb-messages {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      background: #f9fafb;
    }

    .vcb-msg {
      max-width: 82%;
      padding: 10px 14px;
      border-radius: 14px;
      font-size: 13px;
      line-height: 1.5;
      word-wrap: break-word;
    }
    .vcb-msg-user {
      align-self: flex-end;
      background: ${PRIMARY_COLOR};
      color: #fff;
      border-bottom-right-radius: 4px;
    }
    .vcb-msg-bot {
      align-self: flex-start;
      background: #fff;
      color: #1f2937;
      border: 1px solid #e5e7eb;
      border-bottom-left-radius: 4px;
    }

    .vcb-typing {
      align-self: flex-start;
      display: flex; gap: 4px; padding: 12px 16px;
      background: #fff; border: 1px solid #e5e7eb;
      border-radius: 14px; border-bottom-left-radius: 4px;
    }
    .vcb-typing span {
      width: 6px; height: 6px; border-radius: 50%;
      background: #9ca3af;
      animation: vcb-bounce 1.4s ease-in-out infinite;
    }
    .vcb-typing span:nth-child(2) { animation-delay: 0.2s; }
    .vcb-typing span:nth-child(3) { animation-delay: 0.4s; }
    @keyframes vcb-bounce {
      0%, 80%, 100% { transform: translateY(0); }
      40% { transform: translateY(-6px); }
    }

    #vcb-input-area {
      padding: 12px;
      border-top: 1px solid #e5e7eb;
      display: flex;
      gap: 8px;
      background: #fff;
      flex-shrink: 0;
    }
    #vcb-input {
      flex: 1;
      border: 1px solid #e5e7eb;
      border-radius: 10px;
      padding: 10px 14px;
      font-size: 13px;
      outline: none;
      color: #1f2937;
      background: #f9fafb;
      transition: border-color 0.2s;
    }
    #vcb-input:focus { border-color: ${PRIMARY_COLOR}; }
    #vcb-input::placeholder { color: #9ca3af; }
    #vcb-send {
      width: 38px; height: 38px;
      border-radius: 10px;
      background: ${PRIMARY_COLOR};
      color: #fff;
      border: none;
      cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      flex-shrink: 0;
      transition: opacity 0.2s;
    }
    #vcb-send:disabled { opacity: 0.4; cursor: not-allowed; }
    #vcb-send svg { width: 16px; height: 16px; }

    #vcb-powered {
      text-align: center;
      padding: 6px;
      font-size: 10px;
      color: #9ca3af;
      background: #fff;
      border-top: 1px solid #f3f4f6;
    }

    @media (max-width: 440px) {
      #vcb-window {
        width: calc(100vw - 16px);
        height: calc(100vh - 100px);
        right: 8px; left: 8px; bottom: 80px;
        border-radius: 12px;
      }
    }
  `;

  // ── SVG Icons ─────────────────────────────────────────────
  const ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  const ICON_BOT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="m2 14 2-2-2-2"/><path d="m22 14-2-2 2-2"/><path d="M15 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"/><path d="M9 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';

  // ── Render ────────────────────────────────────────────────
  function render() {
    // Inject styles
    const style = document.createElement('style');
    style.textContent = STYLES;
    document.head.appendChild(style);

    // Container
    const container = document.createElement('div');
    container.id = 'vcb-widget';
    container.innerHTML = `
      <button id="vcb-bubble" aria-label="Open chat">${ICON_CHAT}</button>
      <div id="vcb-window">
        <div id="vcb-header">
          <div id="vcb-header-avatar">${ICON_BOT}</div>
          <div id="vcb-header-info">
            <h3>${esc(BOT_NAME)}</h3>
            <p>Online</p>
          </div>
          <button id="vcb-close" aria-label="Close chat">${ICON_CLOSE}</button>
        </div>
        <div id="vcb-messages"></div>
        <div id="vcb-input-area">
          <input id="vcb-input" type="text" placeholder="Type a message..." autocomplete="off" />
          <button id="vcb-send" aria-label="Send" disabled>${ICON_SEND}</button>
        </div>
        <div id="vcb-powered">Powered by VarChatBot</div>
      </div>
    `;
    document.body.appendChild(container);

    // References
    const bubble = document.getElementById('vcb-bubble');
    const win = document.getElementById('vcb-window');
    const closeBtn = document.getElementById('vcb-close');
    const msgContainer = document.getElementById('vcb-messages');
    const input = document.getElementById('vcb-input');
    const sendBtn = document.getElementById('vcb-send');

    // Toggle open/close
    bubble.addEventListener('click', () => toggle(true));
    closeBtn.addEventListener('click', () => toggle(false));

    function toggle(open) {
      isOpen = open;
      win.classList.toggle('vcb-open', open);
      bubble.style.display = open ? 'none' : 'flex';
      if (open) {
        input.focus();
        // Show greeting on first open
        if (messages.length === 0) {
          addMessage('bot', GREETING);
        }
      }
    }

    // Input handling
    input.addEventListener('input', () => {
      sendBtn.disabled = !input.value.trim() || isLoading;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    sendBtn.addEventListener('click', send);

    function addMessage(role, text) {
      messages.push({ role, text });
      const div = document.createElement('div');
      div.className = `vcb-msg vcb-msg-${role === 'user' ? 'user' : 'bot'}`;
      div.innerHTML = formatText(text);
      msgContainer.appendChild(div);
      msgContainer.scrollTop = msgContainer.scrollHeight;
      return div;
    }

    function showTyping() {
      const div = document.createElement('div');
      div.className = 'vcb-typing';
      div.id = 'vcb-typing';
      div.innerHTML = '<span></span><span></span><span></span>';
      msgContainer.appendChild(div);
      msgContainer.scrollTop = msgContainer.scrollHeight;
    }

    function removeTyping() {
      const el = document.getElementById('vcb-typing');
      if (el) el.remove();
    }

    async function send() {
      const text = input.value.trim();
      if (!text || isLoading) return;

      addMessage('user', text);
      input.value = '';
      sendBtn.disabled = true;
      isLoading = true;
      showTyping();

      const history = messages.slice(-20).map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.text,
      }));

      try {
        const res = await fetch(`${API_URL}/api/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-shopify-shop-domain': SHOP_DOMAIN,
          },
          body: JSON.stringify({
            sessionId,
            message: text,
            history: history.slice(0, -1), // exclude the message we just sent (it's in 'message')
            stream: true,
          }),
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        removeTyping();

        // Create bot message div for streaming
        const botDiv = document.createElement('div');
        botDiv.className = 'vcb-msg vcb-msg-bot';
        msgContainer.appendChild(botDiv);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (!raw || raw === '[DONE]') continue;

            try {
              const event = JSON.parse(raw);
              if (event.type === 'delta' && event.text) {
                fullText += event.text;
                botDiv.innerHTML = formatText(fullText);
                msgContainer.scrollTop = msgContainer.scrollHeight;
              }
            } catch {}
          }
        }

        if (!fullText) {
          botDiv.innerHTML = formatText("Sorry, I couldn't process that. Please try again.");
          fullText = "Sorry, I couldn't process that. Please try again.";
        }

        messages.push({ role: 'bot', text: fullText });
      } catch (err) {
        removeTyping();
        addMessage('bot', 'Sorry, something went wrong. Please try again.');
        console.error('[VarChatBot]', err);
      } finally {
        isLoading = false;
        sendBtn.disabled = !input.value.trim();
      }
    }
  }

  // ── Helpers ───────────────────────────────────────────────
  function esc(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function formatText(text) {
    // Escape HTML first
    let html = esc(text);
    // Bold: **text**
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    // Line breaks
    html = html.replace(/\n/g, '<br>');
    return html;
  }

  // ── Init ──────────────────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', render);
  } else {
    render();
  }
})();
