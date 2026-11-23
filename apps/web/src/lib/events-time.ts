export function eventLocalTime(value: string | null, timezone: string): string {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
export function eventInstant(value: string, timezone: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Invalid schedule');
  const target = Date.parse(value + ':00Z');
  let instant = target;
  for (let i = 0; i < 4; i++) {
    const represented = Date.parse(
      eventLocalTime(new Date(instant).toISOString(), timezone) + ':00Z',
    );
    const correction = target - represented;
    if (!correction) return new Date(instant).toISOString();
    instant += correction;
  }
  throw new Error('This local time does not exist in the selected timezone');
}
