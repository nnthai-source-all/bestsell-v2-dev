(function () {
    'use strict';
    var root = document.documentElement;
    if (!root || !root.hasAttribute('data-look')) return;
    var valid = { 'so-cai': 1, 'bang-hieu': 1, 'xuong': 1 };
    try {
        var saved = localStorage.getItem('bestsell_look');
        if (saved && valid[saved]) {
            root.setAttribute('data-look', saved);
        }
    } catch (_) {
        // Storage blocked: keep HTML default data-look="so-cai"
    }
})();
