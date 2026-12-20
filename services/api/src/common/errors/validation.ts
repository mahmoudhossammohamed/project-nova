import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { ApiException } from './api-exception';

export interface FieldIssue {
  field: string;
  message: string;
}

/** Flattens class-validator errors (including nested objects/arrays) into `[{ field, message }]`. */
export function flattenValidationErrors(errors: ValidationError[], parent = ''): FieldIssue[] {
  const issues: FieldIssue[] = [];
  for (const error of errors) {
    const field = parent ? `${parent}.${error.property}` : error.property;
    if (error.constraints) {
      for (const message of Object.values(error.constraints)) issues.push({ field, message });
    }
    if (error.children?.length) issues.push(...flattenValidationErrors(error.children, field));
  }
  return issues;
}

/**
 * The global validation pipe: whitelist + reject unknown properties + transform to DTO types.
 * Failures become `400 VALIDATION_FAILED` with `details: [{ field, message }]`.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    stopAtFirstError: false,
    exceptionFactory: (errors) => ApiException.validation(flattenValidationErrors(errors)),
  });
}
