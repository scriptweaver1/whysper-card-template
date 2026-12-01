/* =====================================================================
   feed-columns.js  (OPTIONAL add-on: the 1 / 2 / 3 cards-per-row switch)

   Completely independent from the card: it only needs a wrapper element that contains
   ".feed-toolbar" and ".feed" (see index.html). Delete this file and feed-columns.css if you
   lay out your feed some other way.

   USAGE
       setupColumnsPerRowSwitch(document.getElementById('feed-wrapper'));

   OPTIONS (second argument)
       storageKey: 'post-card-columns'    where the reader's choice is remembered
       initialColumns: 1                  used until the reader picks something

   The reader's choice is remembered in localStorage. If they open the site on a smaller screen
   than their saved choice fits, the layout drops to the largest option that fits, and the saved
   choice is kept for when they return to a bigger screen.

   The whole file is wrapped in a function, so the only name it adds to the page is setupColumnsPerRowSwitch.
   ===================================================================== */
const setupColumnsPerRowSwitch = (() => {

  /* Each choice only appears on screens at least this many pixels wide. Edit to taste. */
  const COLUMN_MINIMUM_SCREEN_WIDTHS = { 1: 0, 2: 760, 3: 1100 };

  /* Inner markup of the three 24x24 icons: one, two or three rectangles. */
  const ICONS = {
    columns1: '<rect x="6" y="4" width="12" height="16" rx="2" stroke="currentColor" stroke-width="1.8" fill="none"/>',
    columns2: '<rect x="3.5" y="4" width="7.5" height="16" rx="2" stroke="currentColor" stroke-width="1.8" fill="none"/><rect x="13" y="4" width="7.5" height="16" rx="2" stroke="currentColor" stroke-width="1.8" fill="none"/>',
    columns3: '<rect x="2.5" y="4" width="5" height="16" rx="1.6" stroke="currentColor" stroke-width="1.8" fill="none"/><rect x="9.5" y="4" width="5" height="16" rx="1.6" stroke="currentColor" stroke-width="1.8" fill="none"/><rect x="16.5" y="4" width="5" height="16" rx="1.6" stroke="currentColor" stroke-width="1.8" fill="none"/>'
  };

  /* One button: an icon inside a <button>. */
  function createColumnButton(columns) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', columns === 1 ? '1 card per row' : `${columns} cards per row`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS['columns' + columns];
    button.append(svg);
    return button;
  }

  return function setupColumnsPerRowSwitch(feedWrapperElement, { storageKey = 'post-card-columns', initialColumns = 1 } = {}) {
    const toolbar = feedWrapperElement.querySelector('.feed-toolbar');
    const columnOptions = Object.keys(COLUMN_MINIMUM_SCREEN_WIDTHS).map(Number);   // [1, 2, 3]

    // One media query per option, e.g. "(min-width: 760px)". The browser tells us when each one starts or stops matching.
    const screenWidthQueries = Object.fromEntries(
      columnOptions.map(columns => [columns, matchMedia(`(min-width: ${COLUMN_MINIMUM_SCREEN_WIDTHS[columns]}px)`)])
    );

    // The reader's last choice (localStorage can throw in private mode, so it is wrapped in try/catch).
    let chosenColumns = initialColumns;
    try { chosenColumns = Number(localStorage.getItem(storageKey)) || initialColumns; } catch (_) {}

    // Build the button group.
    const buttonGroup = document.createElement('div');
    buttonGroup.className = 'columns-per-row-switch';
    buttonGroup.setAttribute('role', 'group');
    buttonGroup.setAttribute('aria-label', 'Cards per row');
    const buttonsByColumns = {};
    columnOptions.forEach(columns => {
      const button = createColumnButton(columns);
      button.addEventListener('click', () => {
        chosenColumns = columns;
        try { localStorage.setItem(storageKey, columns); } catch (_) {}
        applyColumnsToFeed();
      });
      buttonsByColumns[columns] = button;
      buttonGroup.append(button);
    });
    toolbar.append(buttonGroup);

    /* Works out the columns that can actually be used right now, applies them,
       and shows only the buttons that make sense on this screen width. */
    function applyColumnsToFeed() {
      const columnsThatFit = columnOptions.filter(columns => screenWidthQueries[columns].matches);   // e.g. [1, 2] on a laptop
      const columnsToUse = Math.max(...columnsThatFit.filter(columns => columns <= chosenColumns));  // the reader's choice, capped to what fits
      feedWrapperElement.dataset.columns = columnsToUse;                                             // the CSS reacts to this attribute
      columnOptions.forEach(columns => {
        buttonsByColumns[columns].hidden = !columnsThatFit.includes(columns);
        buttonsByColumns[columns].setAttribute('aria-pressed', columns === columnsToUse);
      });
      buttonGroup.hidden = columnsThatFit.length < 2;                                                // phones: nothing to choose, hide the switch
    }

    // Re-apply whenever the window is resized across one of the thresholds.
    columnOptions.forEach(columns => screenWidthQueries[columns].addEventListener('change', applyColumnsToFeed));
    applyColumnsToFeed();
  };
})();
