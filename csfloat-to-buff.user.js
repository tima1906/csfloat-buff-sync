// ==UserScript==
// @name         CSFloat → Buff Price Sync
// @namespace    http://tima1906/csfloat-to-buff
// @version      2.8
// @description  Fetch stall data from multiple Steam accounts on CSFloat and auto-fill prices on buff.163.com
// @author       https://t.me/tima1906
// @match        https://buff.163.com/market/steam_inventory*
// @match        https://buff.163.com/market/sell_order*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      csfloat.com
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/tima1906/csfloat-buff-sync/main/csfloat-to-buff.user.js
// @downloadURL  https://raw.githubusercontent.com/tima1906/csfloat-buff-sync/main/csfloat-to-buff.user.js
// ==/UserScript==

(function () {
    'use strict';

    // ==============================
    // ⚙️ CONFIG
    // ==============================
    const CONFIG = {
        exchangeRate: 6.93,    // USD → CNY
        csfloatFee: 0.98,     // CSFloat seller fee (2%)
        buffFee: 0.985,       // Buff listing fee (1.5%)
        storageKey: 'csfloat_items',
    };

    // ==============================
    // 🛠️ UTILS
    // ==============================

    /** Convert CSFloat price (cents USD) → Buff CNY */
    const toCNY = (cents) =>
        Math.round((cents / 100) * CONFIG.exchangeRate * CONFIG.csfloatFee / CONFIG.buffFee * 100) / 100;

    const storage = {
        get: ()     => GM_getValue(CONFIG.storageKey, {}),
        set: (data) => GM_setValue(CONFIG.storageKey, data),
        clear: ()   => GM_setValue(CONFIG.storageKey, {}),
    };

    const makeEl = (tag, styles = {}, attrs = {}) => {
        const el = document.createElement(tag);
        Object.assign(el.style, styles);
        Object.assign(el, attrs);
        return el;
    };

    /** Read all Steam IDs from Buff's account switcher #steamid_container */
    const getSteamIds = () => {
        const items = document.querySelectorAll('#steamid_container li[value]');
        return [...items].map(li => li.getAttribute('value')).filter(Boolean);
    };

    /** Fetch one account's stall from CSFloat API via GM_xmlhttpRequest (bypasses CORS) */
    const fetchStall = (steamId) => new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
            method: 'GET',
            url: `https://csfloat.com/api/v1/users/${steamId}/stall`,
            onload: (res) => {
                if (res.status !== 200) return reject(new Error(`HTTP ${res.status} for ${steamId}`));
                try {
                    const { data = [] } = JSON.parse(res.responseText);
                    resolve(data);
                } catch (e) {
                    reject(new Error(`JSON parse error for ${steamId}`));
                }
            },
            onerror: () => reject(new Error(`Network error for ${steamId}`)),
        });
    });

    /** Insert prices from storage into all price inputs on the current page */
    const insertPricesFromStorage = async () => {
        const data = await storage.get();
        if (!Object.keys(data).length) {
            alert('❌ Нет данных CSFloat. Сначала нажми "Sync CSFloat"');
            return 0;
        }

        let updated = 0;
        document.querySelectorAll('input[name="price"][data-assetid]').forEach(input => {
            const id = input.getAttribute('data-assetid');
            if (id && data[id] && parseFloat(input.value) !== data[id].price) {
                input.value = data[id].price;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                updated++;
                console.log(`💸 ${id} → ${data[id].price} CNY`);
            }
        });

        console.log(`✅ Обновлено цен: ${updated}`);
        return updated;
    };

    /** Watch DOM for anchorSelector, then insert "Вставить" button above it */
    const watchForInsertButton = (btnId, anchorSelector, extraStyles = {}) => {
        const observer = new MutationObserver(() => {
            const anchor = document.querySelector(anchorSelector);
            if (!anchor || document.getElementById(btnId)) return;

            const btn = makeEl('a',
                { display: 'block', marginBottom: '6px', ...extraStyles },
                { id: btnId, href: 'javascript:;', className: 'i_Btn i_Btn_main', textContent: 'Вставить' }
            );

            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const updated = await insertPricesFromStorage();
                if (updated === 0) alert('ℹ️ Совпадений не найдено или цены не изменились');
            });

            anchor.insertAdjacentElement('beforebegin', btn);
            console.log(`✅ Кнопка #${btnId} добавлена`);
        });

        observer.observe(document.body, { childList: true, subtree: true });
    };

    // ==============================
    // 🎯 BUFF SECTION
    // ==============================
    if (!location.hostname.includes('buff.163.com')) return;

    // --- steam_inventory page ---
    if (location.pathname.startsWith('/market/steam_inventory')) {

        // "Sync CSFloat" — fetches stall for all Steam accounts from #steamid_container
        const syncObserver = new MutationObserver(() => {
            const steamidEl = document.querySelector('#search-steamid');
            if (!steamidEl || document.getElementById('buff-sync-csfloat')) return;

            const btn = makeEl('a', {
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '16px',
                padding: '0',
                width: '32px',
                minWidth: '32px',
                marginRight: '8px',
                height: '32px',
                flexShrink: '0',
            }, {
                id: 'buff-sync-csfloat',
                textContent: '🔄',
                href: 'javascript:;',
                className: 'i_Btn i_Btn_sub',
            });

            btn.onclick = async () => {
                const steamIds = getSteamIds();
                if (!steamIds.length) {
                    alert('❌ Steam аккаунты не найдены. Убедись, что список аккаунтов загружен на странице.');
                    return;
                }

                btn.textContent = '⏳';
                btn.style.pointerEvents = 'none';

                const combined = {};
                const errors = [];

                await Promise.allSettled(
                    steamIds.map(async (steamId) => {
                        try {
                            const items = await fetchStall(steamId);
                            items.forEach(({ item, price }) => {
                                combined[item.asset_id] = {
                                    name:    item.market_hash_name,
                                    price:   toCNY(price),
                                    float:   item.float_value,
                                    steamId: steamId,
                                };
                            });
                            console.log(`✅ [${steamId}] загружено: ${items.length} предметов`);
                        } catch (e) {
                            errors.push(steamId);
                            console.error(`❌ [${steamId}]`, e);
                        }
                    })
                );

                await storage.set(combined);

                const total  = Object.keys(combined).length;
                const errMsg = errors.length
                    ? `\n⚠️ Ошибки для аккаунтов:\n${errors.join('\n')}`
                    : '';
                alert(`✅ Синхронизировано: ${total} предметов из ${steamIds.length} аккаунтов${errMsg}`);

                btn.textContent = '🔄';
                btn.style.pointerEvents = '';
            };

            steamidEl.insertAdjacentElement('beforebegin', btn);
            console.log('✅ Кнопка "Sync CSFloat" вставлена');
        });

        syncObserver.observe(document.body, { childList: true, subtree: true });

        // "Select skins" — highlights items that are in CSFloat storage
        const selectObserver = new MutationObserver(() => {
            const refreshBtn = document.querySelector('.l_Right #refresh');
            if (!refreshBtn || document.getElementById('buff-select-csfloat')) return;

            const btn = makeEl('a', {}, {
                id: 'buff-select-csfloat',
                textContent: 'Select skins',
                href: 'javascript:;',
                className: 'i_Btn i_Btn_sub',
            });

            btn.onclick = async () => {
                const data = await storage.get();
                if (!Object.keys(data).length) {
                    alert('❌ Нет данных CSFloat. Сначала нажми 🔄');
                    return;
                }

                let clicked = 0;
                document.querySelectorAll('li[id]').forEach(li => {
                    if (!data[li.id]) return;
                    const checkbox = li.querySelector('.icon_check');
                    if (checkbox && !checkbox.classList.contains('checked')) {
                        checkbox.click();
                        clicked++;
                        console.log(`👉 Выбран: ${li.id}`, data[li.id]);
                    }
                });

                console.log(`✅ Выбрано предметов: ${clicked}`);
            };

            refreshBtn.parentNode.insertBefore(btn, refreshBtn);
            console.log('✅ Кнопка "Select skins" вставлена');
        });

        selectObserver.observe(document.body, { childList: true, subtree: true });

        // "Вставить" button above "Продать"
        watchForInsertButton(
            'csfloat-replace-btn',
            'td.t_Right[width="250"] a.i_Btn.i_Btn_main.confirm',
        );
    }

    // --- sell_order page ---
    if (location.pathname.startsWith('/market/sell_order')) {
        watchForInsertButton(
            'csfloat-sellorder-insert-btn',
            'td.t_Right[width="250"] a.i_Btn.i_Btn_main.confirm',
            { width: '104px' },
        );
    }

})();
