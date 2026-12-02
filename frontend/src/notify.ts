/** Android browsers have the Notification object but refuse to use it without a service worker. */
export const canNotify = () => 'Notification' in window && !/Android/i.test(navigator.userAgent)
