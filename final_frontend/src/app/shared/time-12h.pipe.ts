import { Pipe, PipeTransform } from '@angular/core';

@Pipe({ name: 'time12h' })
export class Time12hPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    if (!value) return '';
    const match = /^([01]?\d|2[0-3]):([0-5]\d)/.exec(value.trim());
    if (!match) return value;
    const hour24 = Number(match[1]);
    const minute = match[2];
    const suffix = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return `${hour12}:${minute} ${suffix}`;
  }
}
