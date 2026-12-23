'use strict';
// Último script da página: só agora todas as telas existem.
boot().catch((e) => { applyStatic(); toast(t('err.generic', { msg: e.message }), 8000); show('screen-setup'); });
