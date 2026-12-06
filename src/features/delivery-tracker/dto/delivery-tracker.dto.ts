import { BooleanOption, StringOption, UserOption } from 'necord';

export enum TrackEditAction {
  ADD = 'add',
  REMOVE = 'remove',
  ADD_CHANNEL = 'add-channel',
  REMARK = 'remark',
  ADD_PHONE = 'add-phone',
}

export class TrackDto {
  @StringOption({
    name: 'code',
    description: 'Tracking code (e.g. SPXVN062281815032)',
    required: true,
  })
  code: string;

  @StringOption({
    name: 'remark',
    description: 'A label/remark for this shipment (e.g. Honor M7P)',
    required: true,
  })
  remark: string;

  @UserOption({
    name: 'broadcast_to',
    description: 'User to broadcast tracking updates to (watchalong)',
    required: false,
  })
  broadcastTo?: any;

  @StringOption({
    name: 'notify',
    description: 'Where to send updates (Telegram needs /delivery link)',
    required: false,
    choices: [
      { name: 'Here (default)', value: 'here' },
      { name: 'My Telegram', value: 'other' },
      { name: 'Here + my Telegram', value: 'both' },
    ],
  })
  notify?: 'here' | 'other' | 'both';
}

export class LinkDto {
  @StringOption({
    name: 'code',
    description: 'The code from /link in the Telegram bot',
    required: true,
  })
  code: string;
}

export class SilentDto {
  @BooleanOption({
    name: 'transit',
    description: 'Silence in-transit updates (milestones still ping)',
    required: false,
  })
  transit?: boolean;

  @BooleanOption({
    name: 'night',
    description: 'Silence everything 22:00-07:00 (Vietnam time)',
    required: false,
  })
  night?: boolean;

  @BooleanOption({
    name: 'dm',
    description: 'Apply to your DMs instead of this channel',
    required: false,
  })
  dm?: boolean;
}

export class UntrackDto {
  @StringOption({
    name: 'tracking_code',
    description: 'The tracking code to stop tracking',
    required: true,
  })
  trackingCode: string;
}

export class TrackInfoDto {
  @StringOption({
    name: 'tracking_code',
    description: 'The tracking code to view history',
    required: true,
  })
  trackingCode: string;
}

export class TrackRefetchDto {
  @StringOption({
    name: 'tracking_code',
    description: 'The tracking code to forcefully refetch history for',
    required: true,
  })
  trackingCode: string;
}

export class TrackEditDto {
  @StringOption({
    name: 'code',
    description: 'The tracking code to edit',
    required: true,
  })
  code: string;

  @StringOption({
    name: 'action',
    description: 'Action to perform: add, remove, add-channel, remark',
    required: true,
    choices: [
      { name: 'Add User (DM)', value: TrackEditAction.ADD },
      { name: 'Remove User', value: TrackEditAction.REMOVE },
      { name: 'Add Channel', value: TrackEditAction.ADD_CHANNEL },
      { name: 'Update Remark', value: TrackEditAction.REMARK },
      { name: 'Add/Update Phone', value: TrackEditAction.ADD_PHONE },
    ],
  })
  action: TrackEditAction;

  @UserOption({
    name: 'user',
    description: 'User to add/remove from broadcast',
    required: false,
  })
  user?: any;

  @StringOption({
    name: 'value',
    description:
      'New remark text, User ID, or 4-digit phone (depends on action)',
    required: false,
  })
  value?: string;
}
