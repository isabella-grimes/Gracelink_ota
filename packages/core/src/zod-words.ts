/** Plain words for a wrong input. Customers and staff read them next to the form; zod's own speak of types and patterns. */
import * as z from 'zod';

const NOT_A: Record<string, string> = { string: 'Must be text', number: 'Must be a number', int: 'Must be a whole number', boolean: 'Must be yes or no', array: 'Must be a list' };

z.config({
  customError: (i) => {
    if (i.input === undefined && (i.code === 'invalid_type' || i.code === 'invalid_value')) return 'Required';
    switch (i.code) {
      case 'invalid_type': return NOT_A[i.expected] ?? 'Invalid value';
      case 'too_small':
        if (i.origin === 'string') return Number(i.minimum) <= 1 ? 'Required' : `Too short: at least ${i.minimum} characters`;
        if (i.origin === 'array') return `Add at least ${i.minimum}`;
        return `Must be ${i.inclusive ? 'at least' : 'more than'} ${i.minimum}`;
      case 'too_big':
        if (i.origin === 'string') return `Too long: at most ${i.maximum} characters`;
        if (i.origin === 'array') return `Too many: at most ${i.maximum}`;
        return `Must be ${i.inclusive ? 'at most' : 'less than'} ${i.maximum}`;
      case 'invalid_format': return i.format === 'email' ? 'Enter a valid email address' : i.format === 'url' ? 'Enter a full web address, starting with https://' : 'Invalid format';
      case 'invalid_value': return i.values.length > 1 ? `Must be one of: ${i.values.join(', ')}` : 'Invalid value';
      case 'invalid_union': case 'invalid_key': case 'invalid_element': return 'Invalid value';
      default: return undefined;
    }
  },
});
