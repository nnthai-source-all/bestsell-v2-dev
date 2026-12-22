(function () {
    'use strict';
    var root = document.documentElement;
    if (!root || !root.hasAttribute('data-look')) return;
    var valid = ['so-cai', 'bang-hieu', 'xuong'];
    try {
        var saved = localStorage.getItem('bestsell_look');
        if (saved && valid.includes(saved)) {
            root.setAttribute('data-look', saved);
        }
    } catch (_) {
        // Storage blocked: keep HTML default data-look="so-cai"
    }
})();
