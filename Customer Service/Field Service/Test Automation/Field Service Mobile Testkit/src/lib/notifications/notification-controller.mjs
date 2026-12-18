export class NotificationController {
  constructor({ android, reacquire = null }) {
    if (!android) throw new Error('NotificationController requires an Android notification adapter.');
    this.android = android;
    this.reacquire = reacquire;
  }

  bindReacquire(reacquire) {
    if (reacquire != null && typeof reacquire !== 'function') {
      throw new Error('NotificationController reacquire callback must be a function.');
    }
    this.reacquire = reacquire;
    return this;
  }

  inventory(options = {}) {
    return this.android.inventory(options);
  }

  async waitFor(match, options = {}) {
    return this._decorate(await this.android.waitFor(match, options));
  }

  waitForPush(match, options = {}) {
    if (match && typeof match === 'object' && !(match instanceof RegExp) && options.timeoutMs == null) {
      const { timeoutMs, pollMs, includeExisting, ...criteria } = match;
      const waitOptions = { timeoutMs, pollMs, includeExisting };
      return bookingIdentityTokens(criteria).length
        ? this.waitForBooking(criteria, waitOptions)
        : this.waitFor(criteria, waitOptions);
    }
    return this.waitFor(match, options);
  }

  waitForPayload(match, options = {}) {
    return this.android.waitForPayload(match, options);
  }

  waitForBooking(booking, options = {}) {
    const tokens = bookingIdentityTokens(booking);
    if (!tokens.length) {
      throw new Error('waitForBooking requires a booking id, name, number, or work-order identity.');
    }
    return this.waitFor((notification) => {
      const text = [
        notification.title,
        notification.text,
        notification.bigText,
        notification.subText,
      ].filter(Boolean).join('\n').toLowerCase();
      return tokens.some((token) => text.includes(token.toLowerCase()));
    }, options);
  }

  async open(notificationOrBooking, options = {}) {
    const notification = notificationOrBooking?.key
      ? notificationOrBooking
      : await this.waitForBooking(notificationOrBooking, options);
    const opened = await this.android.open(notification, options);
    const page = this.reacquire ? await this.reacquire() : null;
    return {
      ...opened,
      notification: this._decorate(notification),
      page,
    };
  }

  _decorate(notification) {
    return {
      ok: true,
      ...notification,
      open: (options = {}) => this.open(notification, options),
      openBooking: (options = {}) => this.open(notification, options),
    };
  }
}

export function bookingIdentityTokens(booking) {
  if (booking == null) return [];
  if (typeof booking === 'string') return [booking].filter(isUsefulToken);
  const values = [
    booking.id,
    booking.bookingId,
    booking.bookableResourceBookingId,
    booking.bookableresourcebookingid,
    booking.name,
    booking.bookingName,
    booking.bookingNumber,
    booking.msdyn_name,
    booking.workOrderId,
    booking.workOrderNumber,
    booking.workOrder?.id,
    booking.workOrder?.name,
    booking.workOrder?.number,
    booking.workOrder?.msdyn_name,
  ];
  return [...new Set(values.map(normalizeToken).filter(isUsefulToken))];
}

function normalizeToken(value) {
  return value == null ? '' : String(value).replace(/[{}]/g, '').trim();
}

function isUsefulToken(value) {
  return String(value || '').trim().length >= 3;
}
