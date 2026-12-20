import { registerDecorator, type ValidationOptions } from 'class-validator';
import { checkUsername } from './username-rules';

/**
 * Validates a username with the platform rules (`checkUsername`); combine with `@TrimLowercase()`.
 * The failure message is the specific rule that was violated.
 */
export function IsValidUsername(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isValidUsername',
      target: target.constructor,
      propertyName: propertyKey as string,
      options,
      validator: {
        validate: (value: unknown) => typeof value === 'string' && checkUsername(value).valid,
        defaultMessage: (args) => {
          const value = args?.value;
          if (typeof value !== 'string') return 'username must be a string';
          const result = checkUsername(value);
          return result.valid ? 'username is invalid' : result.message;
        },
      },
    });
  };
}
