# Design system: cloth, paper and ink

ShelfChat should look like books, not a dashboard. Tokens live at the top of `src/styles.css`.

- **Cloth** `#1F3A2E`: header, primary buttons, the binding under the open book.
- **Gilt** `#D3AD62`: only stamped on cloth, never as text on paper.
- **Desk** `#E6DBC4` is the page background; **paper** `#FBF6E9` is reserved for things you read or write on.
- **Ink** `#2A2118`, soft ink `#66584A`; **ribbon** `#7B2D26` marks the current place, links and progress.
- **Type**: IM Fell Double Pica for titles, Literata for everything else. Both are self-hosted through Fontsource.

## Components
- **Open book**: the home page hero. The right-hand page holds a real public-domain first line from `src/openings.ts`; Keep reading opens that book.
- **Shelf**: covers stand on a board and scroll along it. Lists are in `shared/featured.js`; the API drops titles that are hidden or unreadable.
- **Cover**: a cloth binding is always drawn, and the source scan fades in over it, so a slow or missing image still looks like a book.
- **Reader**: facing pages on wide screens, one page on phones; Paper, Sepia and Night. Settings and place are stored in the browser.

## Rules
Reading is the primary action; downloading is secondary. Targets are at least 44px where space allows, focus is always visible, and reduced motion is respected. Collection names and mood rules are editorial, not personalised. Rights labels report the source's claim and are not a legal determination.
