<?php
/** Sprite de ícones embutido (sem requisição extra, funciona offline). */
defined('APP_ROOT') || exit;
readfile(APP_ROOT . '/assets/icons.svg');
