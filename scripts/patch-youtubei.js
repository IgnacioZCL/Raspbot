const fs = require('fs');
const path = require('path');

function patchFile(relPath, importStr, oldStr, newStr) {
  const file = path.join(__dirname, '..', relPath);
  if (!fs.existsSync(file)) {
    console.log('[Patch] Not found: ' + relPath);
    return;
  }
  let content = fs.readFileSync(file, 'utf8');
  if (content.includes(importStr)) {
    console.log('[Patch] Already patched or not needed: ' + relPath);
    return;
  }
  if (!content.includes(oldStr)) {
    console.log('[Patch] Could not find target string in: ' + relPath);
    return;
  }
  content = content.replace(oldStr, newStr);
  fs.writeFileSync(file, content);
  console.log('[Patch] Applied to: ' + relPath);
}

// Fix AvatarStackView: DecoratedAvatarView should be accepted alongside AvatarView
patchFile(
  'node_modules/youtubei.js/dist/src/parser/classes/AvatarStackView.js',
  'DecoratedAvatarView',
  "import AvatarView from './AvatarView.js';",
  "import AvatarView from './AvatarView.js';\nimport DecoratedAvatarView from './DecoratedAvatarView.js';"
);

patchFile(
  'node_modules/youtubei.js/dist/src/parser/classes/AvatarStackView.js',
  '[AvatarView, DecoratedAvatarView]',
  'Parser.parseArray(data.avatars, AvatarView)',
  'Parser.parseArray(data.avatars, [AvatarView, DecoratedAvatarView])'
);

// Fix ListItemView: leadingAccessory may also be DecoratedAvatarView
patchFile(
  'node_modules/youtubei.js/dist/src/parser/classes/ListItemView.js',
  'DecoratedAvatarView',
  "import AvatarView from './AvatarView.js';",
  "import AvatarView from './AvatarView.js';\nimport DecoratedAvatarView from './DecoratedAvatarView.js';"
);

patchFile(
  'node_modules/youtubei.js/dist/src/parser/classes/ListItemView.js',
  '[AvatarView, DecoratedAvatarView]',
  'Parser.parseItem(data.leadingAccessory, AvatarView)',
  'Parser.parseItem(data.leadingAccessory, [AvatarView, DecoratedAvatarView])'
);
