/** Representative surfaces for the V2 grammar capability experiment. */
export const GRAMMAR_APP_SCENARIOS = [
  {
    id: 'health-checkin',
    title: 'Health check-in',
    category: 'Wabi observed task app',
    question: 'Can a daily check-in, activity note and recent trend share one task surface?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Matches the observed check-in pattern: daily score, activity, note, history and progress.',
    intent: `primary-[ heading-'Daily Check-in';1 box-'Track symptoms and activity alongside your clinician’s plan.' row-[ range-'Pain score (0–10)';pain;0;10;4 input-'Minutes active';minutes;number ] textarea-'Activity notes';notes button-'Save check-in';health.checkin.save;primary ] supporting-[ row-[ metric-'Latest score';'{{viewModel.lastScore}}' metric-'This week';'{{viewModel.checkinCount}} check-ins' ] heading-'Recent progress';2 chart-'line';'Pain score over seven days';viewModel.checkins.score ] secondary-[ tabs-'health_view';'Today,Progress,Plan' table-'Recent check-ins';viewModel.checkins;'day,score,minutes' ]`,
    viewModel: {
      lastScore: 4,
      checkinCount: 5,
      pain: 4,
      minutes: 25,
      notes: '',
      checkins: [
        { day: 'Mon', score: 6, minutes: 12 }, { day: 'Tue', score: 5, minutes: 20 },
        { day: 'Wed', score: 5, minutes: 16 }, { day: 'Thu', score: 4, minutes: 25 },
        { day: 'Fri', score: 4, minutes: 25 }
      ]
    },
    actions: ['health.checkin.save'],
    limits: ['The slider emits a number for host handling; this SDK experiment does not persist health data or verify clinician guidance.']
  },
  {
    id: 'trip-planner',
    title: 'Trip planner',
    category: 'Wabi public use case',
    question: 'Can a trip plan keep budget, itinerary, bookings and next actions together?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Covers a small itinerary, budget summary, search, bookings and invite action.',
    intent: `card-[ heading-'Lisbon Weekend';1 badge-'May 16–19';info row-[ metric-'Budget used';'{{viewModel.budgetUsed}}' progress-'Trip budget';1820;2500 ] search-'Find a stop';trip_query;viewModel.stops;'city,activity' tabs-'trip_section';'Plan,Bookings,Notes' heading-'Next stops';2 list-'Itinerary';viewModel.itinerary table-'Bookings';viewModel.bookings;'provider,date,status' row-[ button-'Invite traveler';trip.invite;primary button-'Export plan';trip.export;secondary ] ]`,
    viewModel: {
      budgetUsed: '$1,820',
      stops: [
        { city: 'Lisbon', activity: 'Alfama walk' }, { city: 'Sintra', activity: 'Palace visit' },
        { city: 'Cascais', activity: 'Coast day' }
      ],
      itinerary: ['Fri · Alfama walk · 16:00', 'Sat · Sintra palace · 10:00', 'Sun · Cascais coast · 11:00'],
      bookings: [
        { provider: 'Hotel Azul', date: 'May 16', status: 'Confirmed' },
        { provider: 'Rail to Sintra', date: 'May 17', status: 'Booked' }
      ]
    },
    actions: ['trip.invite', 'trip.export'],
    limits: ['No maps, live availability, booking execution or shared traveler state.']
  },
  {
    id: 'meeting-notes',
    title: 'Meeting notes',
    category: 'Wabi Explore example',
    question: 'Can meeting notes, decisions and follow-up actions fit one compact surface?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Combines editable notes, action items, follow-up state and named save/share actions.',
    intent: `card-[ heading-'Product Review';1 badge-'Today · 10:30';info input-'Meeting title';meeting_title;text row-[ metric-'Open actions';'{{viewModel.openActions}}' metric-'Attendees';'{{viewModel.attendeeCount}}' ] textarea-'Capture notes and decisions';meeting_notes heading-'Action items';2 list-'Agreements';viewModel.actionItems checkbox-'Send summary to the team';send_summary;false row-[ button-'Save notes';meeting.save;primary button-'Share summary';meeting.share;secondary ] ]`,
    viewModel: {
      meeting_title: 'Product Review', meeting_notes: 'Keep the first-run flow focused on one task.',
      openActions: 3, attendeeCount: 4,
      actionItems: ['Ava · confirm invite copy · Friday', 'Noah · test mobile layout · Monday', 'Mina · review permissions · Tuesday']
    },
    actions: ['meeting.save', 'meeting.share'],
    limits: ['No transcript/audio ingestion or collaborative editing.']
  },
  {
    id: 'crm-review',
    title: 'CRM review',
    category: 'Business app',
    question: 'Can the grammar cover a small business dashboard and record workflow?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Exercises collections, search, metrics, chart/table pairing and record action.',
    intent: `card-[ heading-'Accounts';1 row-[ metric-'Active accounts';'{{viewModel.activeCount}}' metric-'Pipeline';'{{viewModel.pipeline}}' ] search-'Find an account';account_query;viewModel.accounts;'name,stage' tabs-'account_view';'Accounts,Stages' table-'Account pipeline';viewModel.accounts;'name,stage,value,owner' row-[ chart-'donut';'Pipeline by stage';viewModel.accounts.stage list-'Stage values';viewModel.accounts.stage ] button-'Add account';crm.account.create;primary ]`,
    viewModel: {
      activeCount: 8, pipeline: '$284k',
      accounts: [
        { name: 'Northstar Health', stage: 'Review', value: '$72k', owner: 'Ava' },
        { name: 'Pine Labs', stage: 'Discovery', value: '$48k', owner: 'Noah' },
        { name: 'Brightpath', stage: 'Proposal', value: '$91k', owner: 'Mina' }
      ],
    },
    actions: ['crm.account.create'],
    limits: ['No CRM service, record authorization or write receipt; actions are emitted for a host to handle.']
  },
  {
    id: 'shared-task',
    title: 'Shared task + conversation',
    category: 'Wabi collaboration comparison',
    question: 'Can one screen hold a task plan beside its conversation?',
    capabilityLevel: 'Level 2 · UI shell with emitted actions; no shared-service behavior',
    comparison: 'Tests Wabi’s co-located task/chat pattern using current generic components.',
    intent: `card-[ heading-'Launch onboarding';1 row-[ card-[ heading-'Task plan';2 badge-'In progress';info list-'Checklist';viewModel.tasks progress-'Launch readiness';3;5 button-'Share task';task.share;secondary ] card-[ heading-'Conversation';2 list-'Recent messages';viewModel.messages textarea-'Write a reply';reply_draft button-'Send reply';message.send;primary ] ] ]`,
    viewModel: {
      tasks: ['Review invite wording · Ava', 'Check mobile layout · Noah', 'Confirm access rules · Mina'],
      messages: ['Ava · I updated the invite copy.', 'Noah · Mobile preview is ready for review.', 'Mina · I will verify task access.'],
      reply_draft: ''
    },
    actions: ['task.share', 'message.send'],
    limits: ['Messages are plain rows, without avatars, timestamps or message bubbles.', 'No member identity, membership checks, persistence, presence, realtime updates or invitation service.']
  },
  {
    id: 'project-board',
    title: 'Project board',
    category: 'Wabi task app comparison',
    question: 'Can a launch board show the work across stages and create a follow-up?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Covers a three-stage board with lists, progress and a named create action; flexible row cards wrap on phone widths.',
    intent: `card-[ heading-'Product launch';1 badge-'May 28';info tabs-'board_view';'Board,Timeline,Notes' row-[ card-[ heading-'Next';3 list-'Next up';viewModel.next progress-'Stage progress';2;8 ] card-[ heading-'In progress';3 list-'Being worked';viewModel.active progress-'Stage progress';4;8 ] card-[ heading-'Done';3 list-'Finished';viewModel.done progress-'Stage progress';2;8 ] ] button-'Add a task';project.task.create;primary ]`,
    viewModel: {
      next: ['Confirm invite wording · Ava', 'Review permissions · Mina'],
      active: ['Build mobile layout · Noah', 'Connect task state · Ava', 'Write empty state · Mina'],
      done: ['Choose first-run prompt · Ava', 'Capture Wabi reference · Noah']
    },
    actions: ['project.task.create'],
    limits: ['Actions are emitted for a host; there is no project database, assignment service or multiuser state.']
  },
  {
    id: 'email-inbox',
    title: 'Email inbox',
    category: 'Wabi Explore example comparison',
    question: 'Can a focused inbox keep a message list, selected message and reply action together?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Tests an inbox-and-detail surface using collections, transient search, message context and reply action.',
    intent: `card-[ heading-'Inbox';1 tabs-'mail_view';'All,Unread,Sent' search-'Search messages';mail_query;viewModel.inbox;'from,subject' row-[ card-[ heading-'Messages';2 list-'Recent mail';viewModel.inbox ] card-[ heading-'Selected message';2 box-'{{viewModel.selectedSubject}}' box-'{{viewModel.selectedBody}}' button-'Reply';mail.reply;primary ] ] ]`,
    viewModel: {
      selectedSubject: 'Re: Launch invite copy',
      selectedBody: 'The shorter invite reads clearly on a phone. I left two wording notes for review.',
      inbox: ['Ava · Re: Launch invite copy', 'Noah · Mobile layout ready', 'Mina · Access questions']
    },
    actions: ['mail.reply'],
    limits: ['Search is transient in this fixture; there is no mailbox connector, message thread state, sending, or shared conversation.']
  },
  {
    id: 'order-ops',
    title: 'Order operations',
    category: 'Commerce app comparison',
    question: 'Can an order detail surface show its status, line items and next operation?',
    capabilityLevel: 'Level 2 · Single-user task prototype',
    comparison: 'Covers order status, totals, a line-item table, fulfillment progress and explicit host events.',
    intent: `card-[ heading-'Order SM-1042';1 badge-'Packing';warning row-[ metric-'Order total';'$184.00' metric-'Items';'3 products' ] progress-'Fulfillment';2;4 table-'Line items';viewModel.lines;'Product,Quantity,Total' row-[ button-'Mark shipped';order.ship;primary button-'Request refund';order.refund;secondary ] ]`,
    viewModel: {
      lines: [
        { Product: 'Citrus field notebook', Quantity: 1, Total: '$48.00' },
        { Product: 'Mango canvas tote', Quantity: 1, Total: '$76.00' },
        { Product: 'Travel sketch set', Quantity: 1, Total: '$60.00' }
      ]
    },
    actions: ['order.ship', 'order.refund'],
    limits: ['No inventory, payment, shipping or refund service is connected; both buttons only emit named host events.']
  }
];
