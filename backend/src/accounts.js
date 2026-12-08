import { contributorEmails, contactInboxAddress } from './contact.js';
import { checklistItems } from '../../frontend/src/rubricChecklist.js';
import { createClient } from '@supabase/supabase-js';
import { buildSignedConsent } from './consent.js';
import { createTopicReportService } from './topicReportService.js';

export class AccountError extends Error {
  constructor(message, status = 401) { super(message); this.status = status; }
}
export const roles = ['student', 'instructor', 'admin'];
function adminCourseError(error) {
  if (error.code === '42501') return new AccountError('Admin access required.', 403);
  if (error.code === 'P0002') return new AccountError('Course not found.', 404);
  if (error.code === 'PGRST202' || error.code === '42P01') return new AccountError('Course administration is not configured. Apply the latest Supabase migrations, then retry.', 503);
  return new AccountError('Could not load courses. Please retry.', 503);
}
function courseTeacherError(error) {
  const known = {
    42501: ['Admin access required.', 403], P0002: ['Course or teacher not found.', 404],
    FA011: ['No teacher account uses that email.', 404], FA012: ['That teacher already teaches this course.', 409], FA013: ['A course can have up to 20 added teachers.', 409],
    PGRST202: ['Course teachers are not configured. Apply the latest Supabase migrations, then retry.', 503],
  }[error.code];
  return new AccountError(...(known || ['Could not update the course teachers. Please retry.', 503]));
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validAccountEmail(user) {
  return Boolean(user?.id && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user.email || ''));
}

export function createAccountService(env = process.env, clientFactory = createClient) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  function requireConfig() {
    if (!url || !key) throw new AccountError('Accounts are not configured. Contact the app administrator.', 503);
  }
  function adminClient() {
    requireConfig();
    if (!env.SUPABASE_SECRET_KEY) throw new AccountError('Account administration is not configured.', 503);
    return clientFactory(url, env.SUPABASE_SECRET_KEY, options);
  }
  // Fixed in code on purpose: the contact form's inbox is not configurable by environment.
  const contactInboxEmail = contactInboxAddress;
  const receivesContactMessages = account => account.role === 'admin' && account.email?.toLowerCase() === contactInboxEmail;
  async function contactInbox() {
    const { data, error } = await adminClient().from('contact_messages').select('id, name, email, message, created_at').order('created_at', { ascending: false }).limit(100);
    if (error) throw new AccountError('Could not load contact messages. Apply the latest Supabase migrations, then retry.', 503);
    return data.map(item => ({
      id: `contact:${item.id}`,
      title: `Message from ${item.name}`,
      description: item.email,
      contact: { id: item.id, email: item.email, message: item.message, sentAt: item.created_at },
    }));
  }
  async function instructorApplications(account, params, targetId = null) {
    if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
    const page = targetId === null ? Number(params.get('page') || 1) : 1;
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new AccountError('Enter a valid page.', 400);
    if (targetId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) throw new AccountError('Choose a valid account.', 400);
    const { data, error } = await adminClient().rpc('admin_instructor_inbox', { actor_id: account.id, page_number: page, target_id: targetId });
    if (error) throw new AccountError(error.code === '42501' ? 'Admin access required.' : 'Could not load instructor applications.', error.code === '42501' ? 403 : 503);
    return data;
  }
  const topicReports = createTopicReportService(adminClient);
  return {
    topicReports,
    courseAttempts(req, course, params) {
      requireConfig();
      const client = clientFactory(url, key, { ...options, global: { headers: { Authorization: req.headers.authorization } } });
      return topicReports.courseAttempts(client, course, params);
    },
    async getClaudeModel() {
      const { data, error } = await adminClient().from('ai_model_settings').select('model').eq('singleton', true).maybeSingle();
      if (error) throw new AccountError('Could not load the Claude model setting.', 503);
      return data?.model || '';
    },
    async setClaudeModel(account, model) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const { error } = await adminClient().from('ai_model_settings').upsert({ singleton: true, model });
      if (error) throw new AccountError('Could not save the Claude model setting.', 503);
    },
    async recordUsage(record) {
      const { error } = await adminClient().from('ai_usage_events').insert(record);
      if (error) throw new AccountError('Could not record AI usage.', 503);
    },
    async usageAnalytics(account, params) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const days = Number(params.get('days') || 30);
      if (![7, 30, 90].includes(days)) throw new AccountError('Choose a valid date range.', 400);
      const user = params.get('user') || null;
      if (user && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user)) throw new AccountError('Choose a valid user.', 400);
      const { data, error } = await adminClient().rpc('admin_usage_analytics', { actor_id: account.id, window_days: days, target_user: user });
      if (error) throw new AccountError(error.code === '42501' ? 'Admin access required.' : 'Could not load credit usage. Apply the latest Supabase migration and retry.', error.code === '42501' ? 403 : 503);
      return data;
    },
    async assertLearningSurvey(req, account) {
      if (account.role !== 'student') return;
      requireConfig();
      const client = clientFactory(url, key, { ...options, global: { headers: { Authorization: req.headers.authorization } } });
      const { data, error } = await client.rpc('learning_survey_status');
      if (error) throw new AccountError('Could not check the learning survey. Apply the latest database migration and retry.', 503);
      if (data && !data.submittedAt) throw new AccountError('Complete the learning survey before your next topic.', 403);
    },
    async authenticate(req, { allowPending = false } = {}) {
      requireConfig();
      const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization || '');
      if (!match) throw new AccountError('Sign in to your account.');
      const client = clientFactory(url, key, { ...options, global: { headers: { Authorization: `Bearer ${match[1]}` } } });
      const { data, error } = await client.auth.getUser(match[1]);
      if (error || !data?.user) throw new AccountError('Your login expired. Sign in again.');
      if (!validAccountEmail(data.user)) throw new AccountError('A valid email address is required.', 403);
      // The same database function protects direct REST/Storage access and
      // enforces the configured providers and their account eligibility rules.
      const allowed = await client.rpc('account_signed_in');
      if (allowed.error?.code === 'PGRST202') throw new AccountError('Account setup is incomplete. Apply the account approval migration (202610160003_account_approval.sql) in Supabase, then retry.', 503);
      if (allowed.error) throw new AccountError('Could not verify the sign-in method. Contact the app administrator.', 503);
      if (allowed.data !== true) throw new AccountError('Use the enabled sign-in method with your email address.', 403);
      const [profile, assignment] = await Promise.all([
        client.from('profiles').select('*').eq('id', data.user.id).single(),
        client.from('user_roles').select('role').eq('user_id', data.user.id).single(),
      ]);
      if (profile.error || assignment.error || !roles.includes(assignment.data?.role)) throw new AccountError('Could not load your account. Please retry.', 503);
      let consentRequired = profile.data.consent_required === true;
      if (consentRequired) {
        const consent = await client.rpc('has_signed_consent');
        if (consent.error) throw new AccountError('Could not verify your consent agreement. Please retry.', 503);
        consentRequired = consent.data !== true;
      }
      if (!allowPending && consentRequired) throw new AccountError('Sign the consent agreement before continuing.', 403);
      if (!allowPending && profile.data.approved !== true) throw new AccountError('Your account is pending admin approval.', 403);
      return { ...profile.data, role: assignment.data.role, consent_required: consentRequired };
    },
    async signConsent(account, input) {
      const record = await buildSignedConsent(account, input);
      const { error } = await adminClient().from('signed_consents').insert(record);
      // An identical retry or simultaneous submission cannot replace a signature.
      if (error && error.code !== '23505') throw new AccountError('Could not save your signed agreement. Please retry.', 503);
      return { signed: true };
    },
    async downloadConsent(account, targetId = account.id) {
      if (targetId !== account.id && account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new AccountError('Choose a valid account.', 400);
      const { data, error } = await adminClient().from('signed_consents').select('pdf_base64').eq('user_id', targetId).maybeSingle();
      if (error) throw new AccountError('Could not load the signed agreement. Please retry.', 503);
      if (!data) throw new AccountError('No signed agreement is saved for this account.', 404);
      return Buffer.from(data.pdf_base64, 'base64');
    },
    async resolveAssignment(req, input) {
      requireConfig();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.assignmentSessionId || '') || typeof input.assignmentConceptId !== 'string' || input.assignmentConceptId.length > 200) throw new AccountError('Choose a valid assignment.', 400);
      const client = clientFactory(url, key, { ...options, global: { headers: { Authorization: req.headers.authorization } } });
      const { data, error } = await client.rpc('assignment_chat_configuration', { target_session: input.assignmentSessionId, target_concept: input.assignmentConceptId });
      if (error || !data?.concept) throw new AccountError('Assignment not found or enrollment required.', 403);
      const levels = ['remember', 'understand', 'apply', 'analyze'];
      if (!levels.includes(input.level) || levels.indexOf(input.level) > levels.indexOf(data.concept.target)) throw new AccountError('Choose an assigned learning level.', 400);
      return { ...input, topic: data.concept.name, learningType: data.learningType, criterion: data.concept.rubric[input.level], aspects: checklistItems(data.concept.rubric[input.level]) };
    },
    async listUsers(account, params) {
      const targetId = params.get('account');
      if (targetId !== null) return instructorApplications(account, params, targetId);
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const page = Number(params.get('page') || 1);
      const search = (params.get('search') || '').trim();
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || search.length > 200) throw new AccountError('Enter a valid page and search.', 400);
      const { data, error } = await adminClient().rpc('admin_list_users', { actor_id: account.id, page_number: page, search_text: search });
      if (error) throw new AccountError(error.code === '42501' ? 'Admin access required.' : 'Could not load accounts.', error.code === '42501' ? 403 : 503);
      return data;
    },
    /** Saved classmate appearances for the landing page's contributors, keyed by slug; null when unset. */
    async contributorAppearances() {
      const db = adminClient();
      const emails = Object.values(contributorEmails);
      const profiles = await db.from('profiles').select('id, email').or(emails.map(email => `email.ilike.${email}`).join(','));
      if (profiles.error) throw new AccountError('Could not load contributors.', 503);
      const ids = profiles.data.map(profile => profile.id);
      const saved = ids.length ? await db.from('user_customizations').select('user_id, appearance').in('user_id', ids) : { data: [], error: null };
      if (saved.error) throw new AccountError('Could not load contributors.', 503);
      return Object.fromEntries(Object.entries(contributorEmails).map(([slug, email]) => {
        const profile = profiles.data.find(item => item.email?.toLowerCase() === email);
        return [slug, saved.data.find(item => item.user_id === profile?.id)?.appearance ?? null];
      }));
    },
    async submitContactMessage(message) {
      const db = adminClient();
      // A global ceiling backs up the per-visitor limit, which only holds within one server instance.
      const recent = await db.from('contact_messages').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 3_600_000).toISOString());
      if (recent.error) throw new AccountError('Could not send your message. Please try again later.', 503);
      if (recent.count >= 60) throw new AccountError('Too many messages are being sent right now. Please try again later.', 429);
      const { error } = await db.from('contact_messages').insert(message);
      if (error) throw new AccountError('Could not send your message. Please try again later.', 503);
    },
    async deleteContactMessage(account, id) {
      if (!receivesContactMessages(account)) throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AccountError('Choose a valid message.', 400);
      const { error } = await adminClient().from('contact_messages').delete().eq('id', id);
      if (error) throw new AccountError('Could not delete the message. Please retry.', 503);
    },
    async inbox(account, params, req) {
      if (account.role !== 'instructor' && account.role !== 'admin') throw new AccountError('Instructor access required.', 403);
      requireConfig();
      // Invitations are read with the caller's JWT, so each teacher sees only their own.
      const client = clientFactory(url, key, { ...options, global: { headers: { Authorization: req.headers.authorization } } });
      const invited = await client.rpc('course_invitations');
      if (invited.error) throw new AccountError('Could not load course invitations. Apply the latest Supabase migrations, then retry.', 503);
      const invitations = invited.data.map(invitation => ({
        id: `course-invitation:${invitation.courseId}`,
        title: invitation.courseName,
        description: `${invitation.invitedBy} invited you to teach this course.`,
        invitation: { courseId: invitation.courseId, courseName: invitation.courseName },
      }));
      if (account.role === 'instructor') return { messages: invitations, total: invitations.length, pagedTotal: 0, page: 1, pageSize: 25 };
      const contacts = receivesContactMessages(account) ? await contactInbox() : [];
      const { users, ...pagination } = await instructorApplications(account, params);
      const messages = users.map(user => ({
        id: `instructor-application:${user.id}`,
        title: 'Instructor application',
        description: user.display_name ? `${user.display_name} · ${user.email}` : user.email,
        action: { label: 'Review application', href: `/admin?account=${encodeURIComponent(user.id)}` },
      }));
      // Invitations and contact messages sit above the first page of applications; only applications are paged.
      const pinned = [...invitations, ...contacts];
      return { ...pagination, messages: pagination.page === 1 ? [...pinned, ...messages] : messages, total: pagination.total + pinned.length, pagedTotal: pagination.total };
    },
    async listCourses(account, params) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const page = Number(params.get('page') || 1);
      const search = (params.get('search') || '').trim();
      const subjects = params.getAll('subject');
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || search.length > 200 ||
          subjects.length > 20 || subjects.some(subject => !subject || subject.length > 100)) {
        throw new AccountError('Enter a valid page and search.', 400);
      }
      const client = adminClient();
      const args = { actor_id: account.id, page_number: page, search_text: search };
      if (subjects.length) args.subject_filters = subjects;
      const { data, error } = await client.rpc('admin_list_courses', args);
      if (error) throw adminCourseError(error);
      const paths = [...new Set(data.courses.filter(course => course.banner?.type === 'image').map(course => course.banner.path))];
      if (!paths.length) return data;
      const { data: signed } = await client.storage.from('course-banners').createSignedUrls(paths, 3600);
      const urls = new Map(signed?.map(entry => [entry.path, entry.signedUrl]));
      return { ...data, courses: data.courses.map(course => course.banner?.type === 'image'
        ? { ...course, bannerUrl: urls.get(course.banner.path) ?? null }
        : course) };
    },
    async viewCourse(account, id) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AccountError('Choose a valid course.', 400);
      const client = adminClient();
      const [course, teachers] = await Promise.all([
        client.rpc('admin_view_course', { actor_id: account.id, target_course: id }),
        client.rpc('admin_course_teachers', { actor_id: account.id, target_course: id }),
      ]);
      if (course.error || teachers.error) throw adminCourseError(course.error || teachers.error);
      return { ...course.data, teachers: teachers.data };
    },
    async assignCourseTeacher(account, id, email) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!uuidPattern.test(id)) throw new AccountError('Choose a valid course.', 400);
      if (typeof email !== 'string' || !email.trim() || email.length > 254) throw new AccountError('Enter the teacher\'s email.', 400);
      const { data, error } = await adminClient().rpc('admin_assign_course_teacher', { actor_id: account.id, target_course: id, teacher_email: email });
      if (error) throw courseTeacherError(error);
      return { teachers: data };
    },
    async removeCourseTeacher(account, id, teacherId) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!uuidPattern.test(id) || !uuidPattern.test(teacherId)) throw new AccountError('Choose a valid course and teacher.', 400);
      const { data, error } = await adminClient().rpc('admin_remove_course_teacher', { actor_id: account.id, target_course: id, target_teacher: teacherId });
      if (error) throw courseTeacherError(error);
      return { teachers: data };
    },
    async approveAccount(account, id) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AccountError('Choose a valid account.', 400);
      const { data, error } = await adminClient().rpc('admin_approve_account', { actor_id: account.id, target_id: id });
      if (error) {
        const status = error.code === 'P0002' ? 404 : error.code === '42501' ? 403 : 503;
        throw new AccountError(status === 404 ? 'Account not found.' : status === 403 ? 'Admin access required.' : 'Could not approve the account.', status);
      }
      return data;
    },
    async grantPoints(account, id, points) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AccountError('Choose a valid account.', 400);
      if (!Number.isInteger(points) || points < 1 || points > 1000000) throw new AccountError('Enter a whole number from 1 to 1,000,000.', 400);
      const { data, error } = await adminClient().rpc('admin_grant_points', { actor_id: account.id, target_id: id, amount: points });
      if (error) {
        const status = error.code === 'P0002' ? 404 : error.code === '42501' ? 403 : 503;
        throw new AccountError(status === 404 ? 'Account not found.' : status === 403 ? 'Admin access required.' : 'Could not give points.', status);
      }
      return data;
    },
    async deleteAccount(account, id) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AccountError('Choose a valid account.', 400);
      const failure = error => {
        const known = { P0002: ['Account not found.', 404], 42501: ['Admin access required.', 403], FA001: ['You cannot delete your own account.', 409], FA002: ['This account owns courses, so it cannot be deleted.', 409] }[error.code];
        return new AccountError(...(known || ['Could not delete the account.', 503]));
      };
      const client = adminClient();
      const args = { actor_id: account.id, target_id: id };
      const { data: files, error: filesError } = await client.rpc('admin_account_deletion_files', args);
      if (filesError) throw failure(filesError);
      for (const bucket of new Set(files.map(file => file.bucket))) {
        const paths = files.filter(file => file.bucket === bucket).map(file => file.path);
        for (let start = 0; start < paths.length; start += 500) {
          const { error } = await client.storage.from(bucket).remove(paths.slice(start, start + 500));
          if (error) throw new AccountError('Could not delete the account\'s files. Try again.', 503);
        }
      }
      const { data, error } = await client.rpc('admin_delete_account', args);
      if (error) throw failure(error);
      return data;
    },
    // Accounts set up before their owner has signed in. See the account_presets migration.
    async listAccountPresets(account) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const { data, error } = await adminClient().rpc('admin_list_account_presets', { actor_id: account.id });
      if (error) throw new AccountError(error.code === '42501' ? 'Admin access required.' : 'Could not load the accounts set up in advance.', error.code === '42501' ? 403 : 503);
      const options = await adminClient().rpc('admin_preset_course_options', { actor_id: account.id });
      if (options.error) throw new AccountError('Could not load the courses.', 503);
      return { presets: data || [], courses: options.data || [] };
    },
    async saveAccountPreset(account, input) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) throw new AccountError('Enter a valid email address.', 400);
      if (!roles.includes(input?.role)) throw new AccountError('Choose a role.', 400);
      if (name.length > 100) throw new AccountError('Enter a name of up to 100 characters.', 400);
      if (input.role === 'admin' && !email.endsWith('@wpi.edu')) throw new AccountError('An admin set up in advance needs a WPI email.', 400);
      const courses = input.courses === undefined ? [] : input.courses;
      if (!Array.isArray(courses) || courses.length > 20 || courses.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) throw new AccountError('Choose up to 20 courses.', 400);
      const { data, error } = await adminClient().rpc('admin_save_account_preset', { actor_id: account.id, preset_email: email, preset_role: input.role, preset_name: name, preset_courses: courses });
      if (error) {
        const status = error.code === '23505' ? 409 : ['23514', '23503'].includes(error.code) ? 400 : error.code === '42501' ? 403 : 503;
        throw new AccountError(status === 409 ? 'That person already has an account. Change their role in the accounts list.' : error.code === '23503' ? 'A chosen course no longer exists. Reload and choose again.' : status === 400 ? 'Enter a valid email, role, and name.' : status === 403 ? 'Admin access required.' : 'Could not set up the account.', status);
      }
      return data;
    },
    async deleteAccountPreset(account, email) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (typeof email !== 'string' || !email.trim() || email.length > 254) throw new AccountError('Choose a valid email address.', 400);
      const { error } = await adminClient().rpc('admin_delete_account_preset', { actor_id: account.id, preset_email: email });
      if (error) throw new AccountError(error.code === '42501' ? 'Admin access required.' : 'Could not remove the account setup.', error.code === '42501' ? 403 : 503);
      return { deleted: true };
    },
    async changeRole(account, id, role) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || !roles.includes(role)) throw new AccountError('Choose a valid account and role.', 400);
      const { data, error } = await adminClient().rpc('admin_set_role', { actor_id: account.id, target_id: id, new_role: role });
      if (error) {
        const status = error.code === '23514' ? 409 : error.code === 'P0002' ? 404 : error.code === '42501' ? 403 : 503;
        throw new AccountError(status === 409 ? 'The final admin cannot be removed.' : status === 404 ? 'Account not found.' : status === 403 ? 'Admin access required.' : 'Could not update the role.', status);
      }
      return data;
    },
  };
}
