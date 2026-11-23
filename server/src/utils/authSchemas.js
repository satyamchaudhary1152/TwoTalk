import { z } from 'zod';
import { normalizePhoneNumber, normalizeUsername } from './identity.js';

const usernameSchema = z.string()
  .trim()
  .min(3, 'Username must be at least 3 characters.')
  .max(30, 'Username cannot be longer than 30 characters.')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/, 'Use letters, numbers, dots, underscores or hyphens; start with a letter or number.')
  .transform(normalizeUsername);

const phoneNumberSchema = z.string()
  .trim()
  .min(1, 'Enter your phone number with its country code.')
  .max(40, 'Enter a valid phone number.')
  .transform((value, context) => {
    try {
      return normalizePhoneNumber(value);
    } catch (error) {
      context.addIssue({ code: 'custom', message: error.message });
      return z.NEVER;
    }
  });

export const registrationSchema = z.object({
  phoneNumber: phoneNumberSchema,
  username: usernameSchema,
  password: z.string()
    .min(12, 'Password must be at least 12 characters.')
    .max(200, 'Password cannot be longer than 200 characters.'),
  confirmPassword: z.string().max(200, 'Confirmation cannot be longer than 200 characters.')
}).strict().refine((value) => value.password === value.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match.'
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254).optional(),
  username: z.string().trim().min(1).max(254).optional(),
  password: z.string().min(1).max(200)
}).strict().refine((value) => Boolean(value.identifier || value.username), {
  path: ['identifier'],
  message: 'Enter your username or phone number.'
}).refine((value) => !(value.identifier && value.username), {
  path: ['identifier'],
  message: 'Provide only one login identifier.'
});
