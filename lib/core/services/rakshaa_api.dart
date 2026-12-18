import 'dart:async';
import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

/// Thrown when the Rakshaa backend answers with an error (or can't be reached).
class RakshaaApiException implements Exception {
  final int statusCode;
  final String message;
  final String? code;
  final Map<String, dynamic>? body;

  const RakshaaApiException(this.statusCode, this.message, {this.code, this.body});

  @override
  String toString() => 'RakshaaApiException($statusCode, $code): $message';
}

/// Client for the Rakshaa backend (the Next.js app in rakshaa_web/website).
///
/// WhatsApp messages are sent by the backend through the admin-linked OpenWA
/// gateway, so no WhatsApp keys live in the app. Point the app at a different
/// backend with: flutter run --dart-define=RAKSHAA_API_URL=https://your-domain
class RakshaaApi {
  static const String baseUrl = String.fromEnvironment(
    'RAKSHAA_API_URL',
    defaultValue: 'https://rakshaa-pied.vercel.app',
  );

  static Future<Map<String, dynamic>> get(
    String path, {
    bool authenticated = true,
    Duration timeout = const Duration(seconds: 30),
  }) =>
      _send('GET', path, null, authenticated: authenticated, timeout: timeout);

  static Future<Map<String, dynamic>> post(
    String path,
    Map<String, dynamic> body, {
    bool authenticated = false,
    Duration timeout = const Duration(seconds: 30),
  }) =>
      _send('POST', path, body, authenticated: authenticated, timeout: timeout);

  static Future<Map<String, dynamic>> _send(
    String method,
    String path,
    Map<String, dynamic>? body, {
    required bool authenticated,
    required Duration timeout,
  }) async {
    final headers = <String, String>{if (body != null) 'Content-Type': 'application/json'};
    if (authenticated) {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) {
        throw const RakshaaApiException(401, 'Please sign in again.', code: 'NOT_SIGNED_IN');
      }
      final token = await user.getIdToken();
      headers['Authorization'] = 'Bearer $token';
    }

    http.Response res;
    try {
      final uri = Uri.parse('$baseUrl$path');
      final request = method == 'GET'
          ? http.get(uri, headers: headers)
          : http.post(uri, headers: headers, body: jsonEncode(body ?? const {}));
      res = await request.timeout(timeout);
    } on TimeoutException {
      throw const RakshaaApiException(0, 'The server took too long to respond.', code: 'TIMEOUT');
    } catch (_) {
      throw const RakshaaApiException(0, 'No internet connection or the server is unreachable.', code: 'NETWORK');
    }

    Map<String, dynamic> data = {};
    try {
      final decoded = jsonDecode(res.body);
      if (decoded is Map<String, dynamic>) data = decoded;
    } catch (_) {}

    if (res.statusCode >= 200 && res.statusCode < 300) return data;
    throw RakshaaApiException(
      res.statusCode,
      (data['error'] ?? 'Request failed (${res.statusCode})').toString(),
      code: data['code']?.toString(),
      body: data,
    );
  }
}
