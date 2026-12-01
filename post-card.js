/* =====================================================================
   post-card.js  (CORE: the card itself. Required.)

   This file knows nothing about audio players or column layouts. It builds the card:
   header, title, description, badges, tags and the like / dislike / comments footer.
   Optional add-ons (post-card-audio.js, feed-columns.js) plug into the finished card.

   USAGE
       const card = createPostCard(postData, handlers, options);
       container.append(card);

       card.updatePost({ likes: 42 });   // push live changes (websocket, polling, ...)
       card.destroy();                   // call when the card leaves the page

   POST DATA (only id and title are required)
   {
     id: "p_123",
     url: "/post/p_123",                        // the title links here
     author: { name: "Display Name", url: "/u/name", avatarUrl: "https://..." },
     createdAt: "2026-12-01T13:55:00Z",         // ISO string, Date or millisecond timestamp
     sensitiveTheme: "Theme" | ["A", "B"],      // content-warning text; leave out for none
     title: "Post title",
     description: "Long text, clamped behind a Show more button",
     type: "audio",                             // audio | text | image | video | anything
     category: "NSFW",                          // SFW | NSFW | PAID | anything
     audience: "F4M",                           // free-text badge; leave out for none
     tags: ["tag one", "tag two"],
     likes: 0, dislikes: 0, comments: 0,
     myVote: 0                                  // 1 = liked, -1 = disliked, 0 = no vote
   }

   HANDLERS (all optional; a missing handler simply disables that interaction)
     onVote(post, newVote)                  may return a Promise of { likes, dislikes, myVote }
     onComments(post)                       comments button clicked
     onMenu(post, buttonElement)            "..." button clicked
     onOpen(post, event)                    title clicked (plain left-click only)
     onAuthorClick(post, event)             author name clicked
     onTagClick(tag, post, event)           content-tag pill clicked
     onCategoryClick(category, post, event)
     onAudienceClick(audience, post, event)
     onTypeClick(type, post, event)

   OPTIONS
     tagsCollapsed: 5        tags shown before the "+N more" button
     descriptionLines: 3     lines shown before the "Show more" button
     locale: "en"            used for dates and numbers

   HOW ADD-ONS PLUG IN (so you can write your own)
     - Insert your element between ".post-card-body" and ".post-card-footer".
     - If you hold anything that needs cleanup, wrap card.destroy (see post-card-audio.js for the 3-line pattern).

   The whole file is wrapped in a function so its helpers stay private. The only thing it
   adds to the page is the one name: createPostCard.
   ===================================================================== */
const createPostCard = (() => {

  /* Icons are the inner markup of a 24x24 SVG. To swap one, replace its string. */
  const ICONS = {
    like:    '<path d="M7 11v9H4v-9h3zm2 9V11l4-8c1.2 0 2 .9 2 2v4h4.5a1.5 1.5 0 0 1 1.46 1.84l-1.5 7A1.5 1.5 0 0 1 19 19H9z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>',
    dislike: '<path d="M17 13V4h3v9h-3zm-2-9v9l-4 8c-1.2 0-2-.9-2-2v-4H4.5a1.5 1.5 0 0 1-1.46-1.84l1.5-7A1.5 1.5 0 0 1 6 5h9z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>',
    comment: '<path d="M4 5h16v11H9l-5 4V5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/>',
    dots:    '<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>',
    warning: '<path d="M12 3l10 18H2L12 3zm0 7v5m0 3v.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
  };

  /* Used when the caller does not pass a value in the options argument. */
  const DEFAULT_OPTIONS = { tagsCollapsed: 5, descriptionLines: 3, locale: 'en' };

  /* ---------- small helpers (they know nothing about posts) ---------- */

  /* Creates an element with an optional CSS class and text.
     Text goes in through textContent, never innerHTML, so post data can never inject HTML or scripts. */
  function createElementWithClass(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  /* Creates one of the icons above. aria-hidden keeps screen readers quiet; the button around it has the label. */
  function createIcon(iconName) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS[iconName];   // safe: the markup comes from the constant above, never from post data
    return svg;
  }

  /* 1240 -> "1.2K", 7 -> "7". Keeps the counters short. */
  function formatCompactNumber(number, locale) {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(number || 0);
  }

  /* Turns a date into "14 minutes ago", "3 hours ago", "2 days ago", ... using the largest unit that fits. */
  function formatTimeAgo(dateValue, locale) {
    const secondsFromNow = (new Date(dateValue).getTime() - Date.now()) / 1000;   // negative = in the past
    const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    const unitsLargestFirst = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [unitName, secondsInUnit] of unitsLargestFirst) {
      if (Math.abs(secondsFromNow) >= secondsInUnit) return formatter.format(Math.round(secondsFromNow / secondsInUnit), unitName);
    }
    return formatter.format(0, 'second');   // less than a minute: "now"
  }

  /* =====================================================================
     THE CARD
     ===================================================================== */
  return function createPostCard(postData, handlers = {}, options = {}) {
    const settings = { ...DEFAULT_OPTIONS, ...options };   // the caller's options win over the defaults

    /* postState is the single source of truth. Every change (a vote, a live update, "Show more")
       edits postState first and then calls refreshCard(), so the screen can never disagree with the data. */
    const postState = {
      likes: 0, dislikes: 0, comments: 0, myVote: 0, tags: [],
      ...postData,
      isDescriptionExpanded: false,   // has the reader pressed "Show more" on the description?
      areTagsExpanded: false          // has the reader pressed "+N more" on the tags?
    };

    const refs = {};                  // the DOM pieces that change later (counters, tags, ...), filled in by the build functions
    let isDestroyed = false;          // lets a slow server response know the card is gone

    /* ---------- assemble the card ---------- */
    const cardElement = createElementWithClass('article', 'post-card');
    cardElement.dataset.postId = postState.id;
    cardElement.style.setProperty('--post-card-description-lines', settings.descriptionLines);   // read by the CSS line clamp

    const body = createElementWithClass('div', 'post-card-body');
    body.append(buildHeader(), buildTitle());
    const { descriptionElement, showMoreButton } = buildDescription();
    if (postState.description) body.append(descriptionElement, showMoreButton);   // no description text: skip both
    body.append(buildBadgesAndTags());
    cardElement.append(body, buildFooter());

    /* Paint once right after the card is inserted (so measurements like "is the text cut off?" are real),
       and again whenever the description changes size (window resized, web font finished loading). */
    const firstPaintFrame = requestAnimationFrame(refreshCard);
    const descriptionSizeObserver = new ResizeObserver(refreshCard);
    descriptionSizeObserver.observe(descriptionElement);

    /* ---------- public methods ---------- */

    /* Merge new data into the card and repaint it. Example: card.updatePost({ likes: 42 }) */
    cardElement.updatePost = (changes) => {
      Object.assign(postState, changes);
      refreshCard();
    };

    /* Remove the card and stop its observers. Call it whenever a card leaves the page
       (list re-render, virtual scroller recycling it, route change). */
    cardElement.destroy = () => {
      isDestroyed = true;
      cancelAnimationFrame(firstPaintFrame);
      descriptionSizeObserver.disconnect();
      cardElement.remove();
    };

    return cardElement;

    /* ---------- build functions: each one makes one section of the card ---------- */

    /* Top row: avatar, author name, "14 minutes ago", sensitive theme and the "..." menu button. */
    function buildHeader() {
      const header = createElementWithClass('div', 'post-card-header');
      const author = postState.author || {};

      // Avatar: the image if there is one, otherwise a circle with the author's first letter.
      const initial = (author.name || '?').trim().charAt(0).toUpperCase();
      const avatar = createElementWithClass('div', 'post-card-avatar', author.avatarUrl ? '' : initial);
      if (author.avatarUrl) avatar.style.backgroundImage = `url("${author.avatarUrl}")`;

      const details = createElementWithClass('div', 'post-card-header-details');

      // Author name: a real link when the author has a profile url, plain text otherwise.
      const authorName = createElementWithClass(author.url ? 'a' : 'span', 'post-card-author-name', author.name || 'Unknown');
      if (author.url) authorName.href = author.url;
      authorName.addEventListener('click', event => handlers.onAuthorClick && handlers.onAuthorClick(postState, event));

      refs.timeAgo = createElementWithClass('time', 'post-card-time-ago');   // its text is filled in by refreshCard()
      details.append(authorName, refs.timeAgo);

      // Sensitive theme (content warning). Accepts one string or a list; a list is joined with " / ".
      const themeText = [].concat(postState.sensitiveTheme || []).filter(Boolean).join(' / ');
      if (themeText) {
        const theme = createElementWithClass('span', 'post-card-sensitive-theme');
        theme.append(createIcon('warning'), document.createTextNode(themeText));
        theme.title = 'Content warning';
        details.append(theme);
      }

      // The "..." button only reports the click, so your app can open its own menu.
      const menuButton = createElementWithClass('button', 'post-card-menu-button');
      menuButton.type = 'button';
      menuButton.setAttribute('aria-label', 'More options');
      menuButton.append(createIcon('dots'));
      menuButton.addEventListener('click', () => handlers.onMenu && handlers.onMenu(postState, menuButton));

      header.append(avatar, details, menuButton);
      return header;
    }

    /* The title is a real link, so right-click, "open in new tab" and search engines all work. */
    function buildTitle() {
      const title = createElementWithClass('h3', 'post-card-title');
      refs.titleLink = createElementWithClass('a', 'post-card-title-link', postState.title);
      refs.titleLink.href = postState.url || '#';
      refs.titleLink.addEventListener('click', event => {
        const wantsNewTabOrWindow = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
        if (wantsNewTabOrWindow) return;                              // let the browser do its normal thing
        if (handlers.onOpen) {                                        // your app handles navigation (e.g. a single-page-app router)
          event.preventDefault();
          handlers.onOpen(postState, event);
        } else if (!postState.url) {
          event.preventDefault();                                     // no url and no handler: do nothing instead of jumping to "#"
        }
      });
      title.append(refs.titleLink);
      return title;
    }

    /* The description (cut to N lines by CSS) and its "Show more" button.
       Whether the button is visible is decided in refreshCard(). */
    function buildDescription() {
      refs.description = createElementWithClass('p', 'post-card-description', postState.description || '');
      refs.showMoreButton = createElementWithClass('button', 'post-card-text-button', 'Show more');
      refs.showMoreButton.type = 'button';
      refs.showMoreButton.addEventListener('click', () => {
        postState.isDescriptionExpanded = !postState.isDescriptionExpanded;
        refreshCard();
      });
      return { descriptionElement: refs.description, showMoreButton: refs.showMoreButton };
    }

    /* The pill row: post type, category, audience, then the content tags with their "+N more" button. */
    function buildBadgesAndTags() {
      const row = createElementWithClass('div', 'post-card-badges-and-tags');

      // Fixed badges. Each one is only drawn if the post has that field.
      if (postState.type) {
        row.append(createPill('post-card-badge', String(postState.type).charAt(0).toUpperCase() + String(postState.type).slice(1), { type: postState.type }, handlers.onTypeClick, postState.type));
      }
      if (postState.category) {
        const categoryText = String(postState.category).toUpperCase();   // "nsfw" -> "NSFW" so the CSS colour rule matches
        row.append(createPill('post-card-badge', categoryText, { category: categoryText }, handlers.onCategoryClick, postState.category));
      }
      if (postState.audience) {
        row.append(createPill('post-card-badge', postState.audience, { audience: postState.audience }, handlers.onAudienceClick, postState.audience));
      }

      // Content tags are filled in by refreshCard(), because the visible list changes when "+N more" is pressed.
      // display: contents makes this wrapper invisible to the layout, so the pills flow in the same row as the badges.
      refs.tagPills = createElementWithClass('span');
      refs.tagPills.style.display = 'contents';

      refs.tagsToggleButton = createElementWithClass('button', 'post-card-text-button');
      refs.tagsToggleButton.type = 'button';
      refs.tagsToggleButton.addEventListener('click', () => {
        postState.areTagsExpanded = !postState.areTagsExpanded;
        refreshCard();
      });
      row.append(refs.tagPills, refs.tagsToggleButton);
      return row;
    }

    /* Builds one pill. If a click handler was given, the pill is a real <button>; if not, it is a plain <span>,
       so users are never shown something that looks clickable but does nothing.
       dataAttributes become data-* attributes (the CSS uses them to colour badges).
       valueForHandler is what the handler receives, e.g. the tag text. */
    function createPill(className, text, dataAttributes, clickHandler, valueForHandler) {
      const pill = createElementWithClass(clickHandler ? 'button' : 'span', className + (clickHandler ? ' is-clickable' : ''), text);
      if (clickHandler) {
        pill.type = 'button';
        pill.addEventListener('click', event => clickHandler(valueForHandler, postState, event));
      }
      Object.entries(dataAttributes || {}).forEach(([name, value]) => { pill.dataset[name] = value; });
      return pill;
    }

    /* Bottom row: like, dislike and comments. The numbers are filled in by refreshCard(). */
    function buildFooter() {
      const footer = createElementWithClass('div', 'post-card-footer');
      refs.likeButton = createFooterButton('like', 'like', 'Like');
      refs.dislikeButton = createFooterButton('dislike', 'dislike', 'Dislike');
      refs.commentsButton = createFooterButton('comments', 'comment', 'Comments');

      refs.likeButton.addEventListener('click', () => handleVoteClick(1));
      refs.dislikeButton.addEventListener('click', () => handleVoteClick(-1));
      refs.commentsButton.addEventListener('click', () => handlers.onComments && handlers.onComments(postState));

      footer.append(refs.likeButton, refs.dislikeButton, refs.commentsButton);
      return footer;
    }

    /* One footer button: an icon plus a counter. actionName is stored as data-action so CSS and tests can find it. */
    function createFooterButton(actionName, iconName, accessibleLabel) {
      const button = createElementWithClass('button', 'post-card-action-button');
      button.type = 'button';
      button.dataset.action = actionName;
      button.setAttribute('aria-label', accessibleLabel);
      button.append(createIcon(iconName), createElementWithClass('span', 'post-card-action-count', '0'));
      return button;
    }

    /* ---------- repainting (data -> screen) ---------- */

    /* Repaints the whole card from postState. Runs after any change: a click, a vote result, a live update, a resize.
       Rule of the file: never edit the DOM from an event handler. Change postState, then call this. */
    function refreshCard() {
      if (isDestroyed) return;

      // Title and description (they can change through updatePost).
      refs.titleLink.textContent = postState.title;
      refs.titleLink.href = postState.url || '#';
      if (refs.description.textContent !== (postState.description || '')) refs.description.textContent = postState.description || '';
      cardElement.dataset.descriptionExpanded = postState.isDescriptionExpanded;   // the CSS lifts the line clamp when "true"

      // "14 minutes ago" (hovering shows the exact date and time).
      if (postState.createdAt) {
        refs.timeAgo.textContent = formatTimeAgo(postState.createdAt, settings.locale);
        refs.timeAgo.dateTime = new Date(postState.createdAt).toISOString();
        refs.timeAgo.title = new Date(postState.createdAt).toLocaleString(settings.locale);
      } else {
        refs.timeAgo.remove();
      }

      // Show "Show more" only if the text really is cut off (scrollHeight > clientHeight),
      // or if it is already expanded (so the reader can collapse it again).
      const isDescriptionCutOff = refs.description.scrollHeight > refs.description.clientHeight + 1;
      refs.showMoreButton.hidden = !(isDescriptionCutOff || postState.isDescriptionExpanded);
      refs.showMoreButton.textContent = postState.isDescriptionExpanded ? 'Show less' : 'Show more';

      // Tags: the first N, or all of them after "+N more" is pressed. The toggle disappears if everything already fits.
      const allTags = postState.tags || [];
      const visibleTags = postState.areTagsExpanded ? allTags : allTags.slice(0, settings.tagsCollapsed);
      refs.tagPills.replaceChildren(...visibleTags.map(tag => {
        const tagText = String(tag).replace(/^#/, '');                              // tolerate data that still has a leading "#"
        return createPill('post-card-tag', tagText, null, handlers.onTagClick, tagText);
      }));
      refs.tagsToggleButton.hidden = allTags.length <= settings.tagsCollapsed;
      refs.tagsToggleButton.textContent = postState.areTagsExpanded ? 'Show less' : `+${allTags.length - settings.tagsCollapsed} more`;

      // Counters, and the highlighted state of the user's own vote.
      refs.likeButton.querySelector('.post-card-action-count').textContent = formatCompactNumber(postState.likes, settings.locale);
      refs.dislikeButton.querySelector('.post-card-action-count').textContent = formatCompactNumber(postState.dislikes, settings.locale);
      refs.commentsButton.querySelector('.post-card-action-count').textContent = formatCompactNumber(postState.comments, settings.locale);
      refs.likeButton.setAttribute('aria-pressed', postState.myVote === 1);
      refs.dislikeButton.setAttribute('aria-pressed', postState.myVote === -1);
    }

    /* ---------- voting ---------- */

    /* Handles a click on like (+1) or dislike (-1).
       1. Update the numbers immediately ("optimistic"), so the UI feels instant.
       2. Ask the app's onVote handler to save it.
       3. If it returns the server's real numbers, show those. If it fails, put everything back. */
    async function handleVoteClick(clickedDirection) {
      const previousValues = { likes: postState.likes, dislikes: postState.dislikes, myVote: postState.myVote };
      const newVote = postState.myVote === clickedDirection ? 0 : clickedDirection;   // clicking the active button again removes the vote

      // Take the old vote away, then add the new one.
      if (postState.myVote === 1)  postState.likes--;
      if (postState.myVote === -1) postState.dislikes--;
      if (newVote === 1)  postState.likes++;
      if (newVote === -1) postState.dislikes++;
      postState.myVote = newVote;
      refreshCard();

      if (!handlers.onVote) return;                                    // no backend connected: the local change stays

      // While waiting for the server, grey out the buttons so repeated clicks cannot pile up.
      const voteButtons = [refs.likeButton, refs.dislikeButton];
      voteButtons.forEach(button => button.setAttribute('aria-busy', 'true'));
      try {
        const serverValues = await handlers.onVote(postState, newVote);   // expected: { likes, dislikes, myVote }
        if (isDestroyed) return;                                          // the card was removed while waiting
        if (serverValues) Object.assign(postState, serverValues);         // the server's numbers are the truth
      } catch (error) {
        if (!isDestroyed) Object.assign(postState, previousValues);       // saving failed: undo
        console.error('Vote failed', error);
      } finally {
        voteButtons.forEach(button => button.removeAttribute('aria-busy'));
        refreshCard();                                                    // refreshCard ignores destroyed cards by itself
      }
    }
  };
})();
