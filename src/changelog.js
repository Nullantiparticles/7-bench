export const CHANGELOG = [
  {
    version: '3.9.1',
    date: '2027-01-01',
    title: 'Emotes only in chat',
    changes: [
      ['fixed', 'Emotes no longer show up outside chat. An emote named like a number, such as 4, turned the match timer and other numbers into emotes.'],
    ],
  },
  {
    version: '3.9.0',
    date: '2027-01-01',
    title: 'The 1-month badge',
    changes: [
      ['new', 'Everyone who has used 7Protox for a month gets 7TV\'s 1 Month Subscriber badge, with or without a linked 7TV account. If you were already using 7Protox today, you have it now. Pick it in Paint & badge.'],
      ['new', 'Players without a linked 7TV account also get the new badge notice.'],
    ],
  },
  {
    version: '3.8.0',
    date: '2026-12-27',
    title: 'New cosmetics notice',
    changes: [
      ['new', 'A notice in the corner when you get a new paint or badge on your 7TV account, with a button to try it on. It never shows during a match.'],
      ['new', 'A notice when every paint and badge is unlocked for you.'],
    ],
  },
  {
    version: '3.7.1',
    date: '2026-12-27',
    title: 'Small fixes',
    changes: [
      ['fixed', 'Small fixes.'],
    ],
  },
  {
    version: '3.7.0',
    date: '2026-12-27',
    title: 'Small fixes',
    changes: [
      ['fixed', 'Small fixes.'],
    ],
  },
  {
    version: '3.6.9',
    date: '2026-12-26',
    title: 'Class and weapon names',
    changes: [
      ['changed', 'Players whose name is the same as a Protox class or weapon (like melee) get their paint and badge again: on their chat messages, their scoreboard row, their health bar and their profile card. The word stays plain everywhere else, like the kill feed and loadouts.'],
      ['fixed', 'Pick in Link 7TV & settings fills in your Protox name straight away, and no longer turns your name into "7PROTOX" when you click 7Protox to get back to the window.'],
      ['fixed', 'When linking is refused because the name is taken, 7Protox says why on every client.'],
    ],
  },
  {
    version: '3.6.8',
    date: '2026-12-26',
    title: 'Clan paints',
    changes: [
      ['new', 'Clans can have a paint on their tag, the [TAG] after a name on the scoreboard. Everyone with 7Protox sees it.'],
      ['new', 'Clan owners can set their clan\'s paint in game: 7PROTOX menu → Clan paint, using any paint they own on 7TV.'],
      ['fixed', 'Players whose name is the same as a Protox class or weapon (like melee) no longer get their paint shown on that word everywhere in the game.'],
    ],
  },
  {
    version: '3.6.7',
    date: '2026-12-12',
    title: 'Lighter chat in matches',
    changes: [
      ['changed', 'The browser does fewer layout passes when chat messages arrive during a match.'],
      ['changed', 'Emotes take their final size straight away, so a line no longer shifts when its emote images finish loading.'],
    ],
  },
  {
    version: '3.6.6',
    date: '2026-12-12',
    title: 'Sign in on other clients',
    changes: [
      ['new', 'Use your link on more than one browser or client. On the one you linked, open Link 7TV & settings and press Get a sign-in code, then type the code on the other.'],
      ['new', 'Works for free paint names too, and every client stays signed in.'],
      ['fixed', 'Linking on a second client no longer just says "Shared list refused". It tells you how to sign in instead.'],
    ],
  },
  {
    version: '3.6.5',
    date: '2026-12-12',
    title: 'Mentions, counters and new paints',
    changes: [
      ['new', 'Click a name in chat to mention them in your message.'],
      ['new', 'Messages that are only emotes show them bigger. You can turn this off in Chat & display.'],
      ['new', 'A counter by the chat box shows how many characters you have left.'],
      ['new', 'Your name in your current paint and badge shows at the top of the 7PROTOX menu. Click it to change them.'],
      ['new', 'A notice lets you know when a new free paint comes out.'],
    ],
  },
  {
    version: '3.6.4',
    date: '2026-12-11',
    title: 'Menus that match Protox',
    changes: [
      ['changed', 'The 7PROTOX menu, Chat & display, Paint & badge and Link 7TV now look like the Protox settings menus.'],
      ['new', 'They use the UI colors and corner rounding from your Protox settings, and change as soon as you change them.'],
      ['changed', 'Settings switches, the emote size slider and the keybind dropdown work like the ones in Protox.'],
    ],
  },
  {
    version: '3.6.3',
    date: '2026-12-11',
    title: 'Chat extras',
    changes: [
      ['new', 'Press Up in the chat box to bring back what you sent, and Down to go forward again.'],
      ['new', 'Messages that mention your name are highlighted. Turn on a soft ping for mentions in Chat & display.'],
      ['new', 'Hover a message to see when it was sent.'],
      ['new', 'Click an emote in chat to put it in your message, copy its name, or add it to your favourites.'],
      ['new', '7TV overlay emotes, like hats and rain, now sit on top of the emote before them.'],
      ['new', 'Hover a painted name to see their 7TV name, paint and badge.'],
      ['new', 'Emotes show the moment you join, using what 7Protox saved last time.'],
      ['new', 'The 7PROTOX menu tells you when 7Protox or 7TV can\'t be reached.'],
      ['new', 'A Free paints page on the website shows this month\'s free paints on your name.'],
    ],
  },
  {
    version: '3.6.2',
    date: '2026-12-11',
    title: 'Small fixes',
    changes: [
      ['fixed', 'Small fixes and improvements.'],
    ],
  },
  {
    version: '3.6.1',
    date: '2026-12-11',
    title: 'Version in the menu',
    changes: [
      ['new', 'The 7PROTOX menu shows which version you\'re on, next to its name.'],
    ],
  },
  {
    version: '3.6.0',
    date: '2026-12-11',
    title: 'New 7Protox icon',
    changes: [
      ['changed', 'New 7Protox icon on the 7PROTOX tile, menus, picker, chat button, website and Tampermonkey.'],
    ],
  },
  {
    version: '3.5.9',
    date: '2026-12-11',
    title: 'Paints show instantly',
    changes: [
      ['fixed', 'Your paint in chat no longer shows up a moment late at the start of every match. Names are painted the instant they appear.'],
    ],
  },
  {
    version: '3.5.8',
    date: '2026-12-11',
    title: 'Smoother gameplay',
    changes: [
      ['fixed', 'Random frame stutters while playing, most noticeable at high FPS on clients like NERV and P++. 7Protox no longer re-checks the whole page every time the FPS counter, ping or timer changes, and does its background work between matches instead of during them.'],
    ],
  },
  {
    version: '3.5.7',
    date: '2026-12-11',
    title: 'Small fixes',
    changes: [
      ['fixed', 'Small fixes and improvements.'],
    ],
  },
  {
    version: '3.5.6',
    date: '2026-12-11',
    title: 'Updating reloads by itself',
    changes: [
      ['new', 'After you click Update and install it in Tampermonkey, coming back to the game reloads the page by itself to start the new version. You get 3 seconds to click Not now, and it waits until your match is over.'],
      ['new', 'If the update didn\'t install, 7Protox tells you after the reload and offers to try again.'],
    ],
  },
  {
    version: '3.5.5',
    date: '2026-12-11',
    title: 'Chat stays in view with emotes',
    changes: [
      ['fixed', 'Emotes no longer overlap the next line when a message wraps onto two lines.'],
      ['fixed', 'A message with emotes no longer pushes the newest line and the chat input out of view. 7Protox keeps the chat scrolled to the bottom as emotes load.'],
    ],
  },
  {
    version: '3.5.4',
    date: '2026-12-10',
    title: 'Quality-of-life update',
    changes: [
      ['new', 'Type the start of an emote name in chat and press Tab to complete it. Press Tab again for the next match, or Shift+Tab to go back.'],
      ['new', 'The emote picker shows your favourites and recently used emotes first. Right-click an emote to add it to your favourites or remove it.'],
      ['new', 'Hover an emote in chat to see a bigger version, its name and where it comes from.'],
      ['new', 'Chat & display settings in the 7PROTOX menu: emote size, still emotes, Tab completion, and turning paints and badges off.'],
      ['new', 'Hide a player so their paint, badge and personal emotes don\'t show for you.'],
      ['new', 'Names are painted the moment they appear, using what 7Protox saved last time, then refreshed in the background.'],
      ['new', 'After an update, 7Protox shows what changed once.'],
      ['new', 'Copy your settings as a code and paste it into 7Protox in another browser.'],
      ['new', 'Bug reports sent from the game include your version, browser, screen size and page automatically.'],
      ['new', 'The website footer shows whether the shared list and 7TV are online.'],
    ],
  },
  {
    version: '3.5.3',
    date: '2026-12-10',
    title: 'Paints stay on the right player',
    changes: [
      ['fixed', 'Profile cards and scoreboard rows kept a player\'s paint and badge after the game switched them to someone else. 7Protox now takes them off as soon as the name changes and styles the new player instead.'],
    ],
  },
  {
    version: '3.5.1',
    date: '2026-12-10',
    title: 'Emotes no longer push chat down',
    changes: [
      ['fixed', 'A message with an emote or badge made its chat line taller, which cut off the line below it and the chat box. Lines with emotes are now the same height as plain text.'],
    ],
  },
  {
    version: '3.5.0',
    date: '2026-12-10',
    title: 'Free paints without linking',
    changes: [
      ['new', 'You no longer need a 7TV account to wear a free paint. Open Paint & badge, pick your name in chat, click Continue and choose a free paint.'],
      ['changed', 'Linking 7TV later keeps your free paint and adds your own paints and badges.'],
    ],
  },
  {
    version: '3.4.0',
    date: '2026-12-10',
    title: 'Free paints and bug reports',
    changes: [
      ['new', 'Free paints: paints like 7TV\'s monthly paints can be picked by every linked player, owned or not. They\'re marked Free in the Paint & badge picker.'],
      ['new', 'Report a bug in the 7PROTOX menu opens the new bug report form with your version filled in.'],
    ],
  },
  {
    version: '3.3.1',
    date: '2026-12-10',
    title: 'Paints on profile banners',
    changes: [
      ['fixed', 'Paints looking dark and smeared on the profile banner. The banner text shadow now sits behind painted names.'],
    ],
  },
  {
    version: '3.3.0',
    date: '2026-12-10',
    title: 'Keyboard emote picker',
    changes: [
      ['new', 'Press your keybind and start typing: the emote picker search box is ready straight away.'],
      ['new', 'Arrow keys move the highlight, Enter puts the emote in your chat box, and Enter again sends it. Shift+Enter adds an emote and keeps the picker open.'],
      ['changed', 'The picker works with your mouse still locked, so you no longer need Esc first.'],
      ['fixed', 'Emote images appearing inside the picker instead of emote names.'],
    ],
  },
  {
    version: '3.2.0',
    date: '2026-12-10',
    title: 'Follows the protox client rules',
    changes: [
      ['removed', 'The mouse-lock hook added in 2.7.0. The game\'s own functions are no longer touched.'],
      ['removed', 'Filtering of mouse movement and automatic mouse locking and unlocking. The game handles the mouse entirely on its own.'],
      ['changed', 'The emote picker keybind no longer hides the key press from the game.'],
      ['new', 'If your mouse is locked, the emote picker tells you to press Esc to free it.'],
      ['new', 'Update notices are also posted in game chat through the official protox client API.'],
    ],
  },
  {
    version: '3.0.1',
    date: '2026-12-09',
    title: 'Picker search',
    changes: [
      ['new', 'Search box in the Paint & badge picker.'],
    ],
  },
  {
    version: '3.0.0',
    date: '2026-12-09',
    title: 'Paint & badge picker',
    changes: [
      ['new', 'Choose your paint and badge from the ones you own on 7TV. The server checks ownership before saving.'],
      ['new', 'Red dot on the 7PROTOX tile and an Update button in the menu when a new version is out.'],
    ],
  },
  {
    version: '2.9.1',
    date: '2026-12-05',
    title: 'Connection fix',
    changes: [
      ['fixed', 'Linking and the shared list failing with "network error" after 2.9.0.'],
    ],
  },
  {
    version: '2.9.0',
    date: '2026-12-05',
    title: 'New 7Protox logo',
    changes: [
      ['new', '7Protox logo on the tile, menus, picker, chat button and install page.'],
      ['removed', 'Downloading 7TV\'s icon, and permission to contact any website.'],
    ],
  },
  {
    version: '2.8.0',
    date: '2026-12-05',
    title: 'Live updates',
    changes: [
      ['changed', 'The shared list is checked every 2 minutes, and names on screen update without a reload.'],
    ],
  },
  {
    version: '2.7.0',
    date: '2026-12-05',
    title: 'Sensitivity fix',
    changes: [
      ['fixed', 'Mouse sensitivity changing after using the emote picker keybind. Replaced in 3.2.0.'],
    ],
  },
  {
    version: '2.5.0',
    date: '2026-12-04',
    title: 'Mouse unlock for the picker',
    changes: [
      ['new', 'The emote picker freed the mouse in matches. Removed in 3.2.0.'],
    ],
  },
  {
    version: '2.4.0',
    date: '2026-12-04',
    title: '7PROTOX menu and keybind',
    changes: [
      ['new', 'Clicking the 7PROTOX tile opens a menu with the emote picker, keybind and settings.'],
      ['new', 'Keybind to open the emote picker, with presets, record-your-own and Off.'],
      ['new', 'With chat closed, clicking an emote copies its name.'],
    ],
  },
  {
    version: '2.3.0',
    date: '2026-12-04',
    title: 'Emote picker',
    changes: [
      ['new', 'Emote button on the chat box, with a searchable picker grouped by set.'],
    ],
  },
  {
    version: '2.2.0',
    date: '2026-12-04',
    title: 'Install page',
    changes: [
      ['new', 'One-click install from this page, with automatic updates.'],
    ],
  },
  {
    version: '2.1.0',
    date: '2026-12-04',
    title: 'Emote sets',
    changes: [
      ['new', 'Add up to 5 7TV emote sets that show in your messages for everyone.'],
    ],
  },
  {
    version: '2.0.1',
    date: '2026-12-04',
    title: 'Shared list built in',
    changes: [
      ['changed', 'The shared list address is built in, so nobody has to enter it.'],
    ],
  },
  {
    version: '2.0.0',
    date: '2026-12-04',
    title: 'Shared list',
    changes: [
      ['new', 'Link your 7TV account so other players see your personal emotes, paint and badge.'],
      ['new', 'Personal emotes only show in their owner\'s messages.'],
      ['changed', 'Sharper emotes, and requests to 7TV no longer send your cookies.'],
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-04',
    title: 'First release',
    changes: [
      ['new', '7TV emotes in protox chat.'],
      ['new', '7TV paints and badges on linked names, in chat and on the stats page.'],
      ['new', '7PROTOX tile on the main menu.'],
    ],
  },
];
