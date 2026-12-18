import 'package:firebase_auth/firebase_auth.dart';

/// Accounts that open the in-app admin panel instead of the user app.
///
/// This only decides which screens to show. The backend checks the same list
/// (ADMIN_EMAILS / ADMIN_UIDS on the server) before any admin action, so a
/// different account can't do admin things even with a modified app.
/// Override at build time with --dart-define=ADMIN_EMAILS=a@x.com,b@y.com
class AdminConfig {
  static const String _emailsFromBuild = String.fromEnvironment(
    'ADMIN_EMAILS',
    defaultValue: 'rohitsengar02@gmail.com',
  );

  static Set<String> get adminEmails => _emailsFromBuild
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .where((e) => e.isNotEmpty)
      .toSet();

  static bool isAdmin(User? user) {
    final email = user?.email?.trim().toLowerCase();
    return email != null && adminEmails.contains(email);
  }
}
