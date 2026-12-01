import crypto from 'node:crypto';
import readline from 'node:readline';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import User from '../models/User.js';

const BCRYPT_ROUNDS = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Prompts for input on the given stream, hiding typed characters when hidden=true.
 */
export async function askQuestion(query, { hidden = false, input = process.stdin, output = process.stdout } = {}) {
  if (hidden && input.isTTY) {
    return new Promise((resolve, reject) => {
      output.write(query);
      let buffer = '';
      input.setRawMode(true);
      input.resume();
      input.setEncoding('utf8');

      const onData = (ch) => {
        const c = String(ch);
        if (c === '\n' || c === '\r' || c === '\u0004') {
          input.setRawMode(false);
          input.pause();
          input.removeListener('data', onData);
          output.write('\n');
          resolve(buffer);
        } else if (c === '\u0003') {
          input.setRawMode(false);
          input.pause();
          input.removeListener('data', onData);
          output.write('\n');
          reject(new Error('Operation cancelled by user (Ctrl+C).'));
        } else if (c === '\u0008' || c === '\x7f') {
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
          }
        } else {
          buffer += c;
        }
      };

      input.on('data', onData);
    });
  }

  const rl = readline.createInterface({ input, output });
  try {
    return await new Promise((resolve) => rl.question(query, resolve));
  } finally {
    rl.close();
  }
}

/**
 * Validates and provisions or elevates an administrator account.
 */
export async function provisionAdmin({
  name,
  email,
  password,
  confirmPassword,
  confirmElevation,
  input = process.stdin,
  output = process.stdout,
} = {}) {
  if (!name || typeof name !== 'string' || !name.trim()) {
    throw new Error('Administrator full name is required.');
  }
  if (name.trim().length > 80) {
    throw new Error('Name must be 80 characters or fewer.');
  }

  if (!email || typeof email !== 'string' || !email.trim()) {
    throw new Error('Administrator email address is required.');
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.length > 254 || !EMAIL_RE.test(normalizedEmail)) {
    throw new Error('Invalid email address format.');
  }

  const existingUser = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (existingUser) {
    if (existingUser.role === 'admin') {
      output.write(`User "${normalizedEmail}" is already an administrator. No changes required.\n`);
      return { action: 'already_admin', user: existingUser.toProfile() };
    }

    output.write(`\nNotice: Account "${normalizedEmail}" already exists with role: "${existingUser.role}".\n`);
    output.write('CONSEQUENCE NOTICE:\n');
    output.write('  Elevating this user to "admin" grants full administrative privileges, including\n');
    output.write('  viewing all registered user records and managing other user roles.\n');
    output.write('  Existing passwords, identity commitments, and DID will be preserved untouched.\n\n');

    let isConfirmed = false;
    if (confirmElevation !== undefined) {
      isConfirmed = Boolean(confirmElevation);
    } else {
      const answer = await askQuestion('Do you want to elevate this existing user to "admin"? (yes/no): ', {
        input,
        output,
      });
      isConfirmed = answer.trim().toLowerCase() === 'yes' || answer.trim().toLowerCase() === 'y';
    }

    if (!isConfirmed) {
      output.write('Operation cancelled. User role was not modified.\n');
      return { action: 'cancelled', user: existingUser.toProfile() };
    }

    existingUser.role = 'admin';
    await existingUser.save();
    output.write(`User "${normalizedEmail}" successfully elevated to "admin".\n`);
    return { action: 'elevated', user: existingUser.toProfile() };
  }

  // New administrator account creation
  if (!password || typeof password !== 'string') {
    throw new Error('Administrator password is required.');
  }
  if (password.length < 12) {
    throw new Error('Password must be at least 12 characters long.');
  }
  if (password.length > 128) {
    throw new Error('Password must not exceed 128 characters.');
  }

  if (confirmPassword !== undefined && confirmPassword !== password) {
    throw new Error('Passwords do not match.');
  }

  const identityId = `did:aegischain:${crypto.randomUUID()}`;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const newUser = await User.create({
    identityId,
    name: name.trim(),
    email: normalizedEmail,
    passwordHash,
    role: 'admin',
  });

  output.write(`Administrator account created successfully.\n`);
  return { action: 'created', user: newUser.toProfile() };
}

/**
 * Interactive CLI runner when executed directly
 */
async function runCli() {
  console.log('\n========================================');
  console.log(' AegisChain Administrator Provisioning');
  console.log('========================================\n');

  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(env.mongoUri);

    const name = await askQuestion('Administrator Full Name: ');
    const email = await askQuestion('Administrator Email: ');

    const existing = await User.findOne({ email: email.trim().toLowerCase() });
    if (existing) {
      const result = await provisionAdmin({ name, email });
      if (result.action === 'elevated') {
        console.log(`\nAdmin account active: ${result.user.identityId} (${result.user.email})`);
      }
    } else {
      const password = await askQuestion('Administrator Password (min 12 characters): ', { hidden: true });
      const confirmPassword = await askQuestion('Confirm Password: ', { hidden: true });

      const result = await provisionAdmin({ name, email, password, confirmPassword });
      console.log(`\nAdmin account active: ${result.user.identityId} (${result.user.email})`);
    }
  } catch (err) {
    console.error('\nError during provisioning:', err.message || err);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log('Database connection closed.\n');
  }
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*[\\/]/, ''));
if (isDirectRun) {
  runCli();
}
