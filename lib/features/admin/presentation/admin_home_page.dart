import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:rakshaa/core/constants/app_colors.dart';
import 'package:rakshaa/core/services/rakshaa_api.dart';

/// In-app admin panel, shown instead of the user app for admin accounts
/// (see AdminConfig). Every action here is re-checked by the backend.
class AdminHomePage extends StatefulWidget {
  const AdminHomePage({super.key});

  @override
  State<AdminHomePage> createState() => _AdminHomePageState();
}

class _AdminHomePageState extends State<AdminHomePage> {
  static const _pairingStatuses = {'created', 'initializing', 'qr_ready', 'authenticating'};

  Map<String, dynamic>? _status; // GET /api/admin/whatsapp
  Map<String, dynamic>? _overview; // GET /api/admin/overview
  Uint8List? _qrBytes;
  String? _statusError;
  String? _overviewError;
  String? _busy; // 'connect' | 'logout'
  bool _loading = true;

  Timer? _pollTimer;
  Timer? _overviewTimer;

  final _phoneController = TextEditingController();
  final _messageController = TextEditingController();
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _refreshAll();
    _overviewTimer = Timer.periodic(const Duration(seconds: 20), (_) => _loadOverview());
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _overviewTimer?.cancel();
    _phoneController.dispose();
    _messageController.dispose();
    super.dispose();
  }

  Map<String, dynamic>? get _session => _status?['session'] as Map<String, dynamic>?;
  String? get _sessionStatus => _session?['status']?.toString();
  Map<String, dynamic>? get _config => _status?['config'] as Map<String, dynamic>?;
  Map<String, dynamic>? get _gateway => _status?['gateway'] as Map<String, dynamic>?;

  Future<void> _refreshAll() async {
    await Future.wait([_loadStatus(), _loadOverview()]);
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _loadStatus() async {
    try {
      final data = await RakshaaApi.get('/api/admin/whatsapp');
      Uint8List? qr;
      if ((data['session'] as Map?)?['status'] == 'qr_ready') {
        final q = await RakshaaApi.get('/api/admin/whatsapp/qr');
        qr = _decodeDataUrl(q['qrCode']?.toString());
      }
      if (!mounted) return;
      setState(() {
        _status = data;
        _qrBytes = qr;
        _statusError = null;
      });
    } on RakshaaApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _statusError = e.message;
        if (e.body?['config'] is Map) _status = {'config': e.body!['config']};
      });
    }
    _schedulePoll();
  }

  Future<void> _loadOverview() async {
    try {
      final data = await RakshaaApi.get('/api/admin/overview');
      if (!mounted) return;
      setState(() {
        _overview = data;
        _overviewError = null;
      });
    } on RakshaaApiException catch (e) {
      if (!mounted) return;
      setState(() => _overviewError = e.message);
    }
  }

  // Poll every 3 seconds while the WhatsApp session is pairing, so the QR stays fresh.
  void _schedulePoll() {
    _pollTimer?.cancel();
    if (_pairingStatuses.contains(_sessionStatus)) {
      _pollTimer = Timer(const Duration(seconds: 3), _loadStatus);
    }
  }

  Uint8List? _decodeDataUrl(String? dataUrl) {
    if (dataUrl == null || !dataUrl.contains(',')) return null;
    try {
      return base64Decode(dataUrl.substring(dataUrl.indexOf(',') + 1));
    } catch (_) {
      return null;
    }
  }

  Future<void> _connect() async {
    setState(() => _busy = 'connect');
    try {
      await RakshaaApi.post('/api/admin/whatsapp/connect', const {}, authenticated: true, timeout: const Duration(seconds: 60));
      await _loadStatus();
    } on RakshaaApiException catch (e) {
      _toast(e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _disconnect() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Disconnect WhatsApp?'),
        content: const Text('SOS alerts and signup codes will stop until you link a number again.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Disconnect', style: TextStyle(color: AppColors.emergencyRed)),
          ),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = 'logout');
    try {
      await RakshaaApi.post('/api/admin/whatsapp/logout', const {}, authenticated: true, timeout: const Duration(seconds: 60));
      await _loadStatus();
      _toast('WhatsApp disconnected');
    } on RakshaaApiException catch (e) {
      _toast(e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _sendMessage() async {
    final phone = _phoneController.text.trim();
    if (phone.isEmpty) {
      _toast('Enter a mobile number', error: true);
      return;
    }
    setState(() => _sending = true);
    try {
      await RakshaaApi.post(
        '/api/admin/whatsapp/test',
        {'phone': phone, 'text': _messageController.text.trim()},
        authenticated: true,
      );
      _messageController.clear();
      _toast('Message sent');
      _loadOverview();
    } on RakshaaApiException catch (e) {
      _toast(e.message, error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _logout() async {
    _pollTimer?.cancel();
    _overviewTimer?.cancel();
    await FirebaseAuth.instance.signOut();
    if (mounted) context.go('/login');
  }

  void _toast(String text, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(text), backgroundColor: error ? AppColors.emergencyRed : AppColors.deepNavy),
    );
  }

  @override
  Widget build(BuildContext context) {
    final email = FirebaseAuth.instance.currentUser?.email ?? '';
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        titleSpacing: 20,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Rakshaa Admin', style: TextStyle(color: AppColors.deepNavy, fontWeight: FontWeight.w800, fontSize: 20)),
            Text(email, style: const TextStyle(color: AppColors.textSecondary, fontSize: 12)),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh_rounded, color: AppColors.deepNavy),
            onPressed: _refreshAll,
          ),
          IconButton(
            tooltip: 'Log out',
            icon: const Icon(Icons.logout_rounded, color: AppColors.deepNavy),
            onPressed: _logout,
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _refreshAll,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                children: [
                  _whatsAppCard(),
                  const SizedBox(height: 14),
                  _sendMessageCard(),
                  const SizedBox(height: 14),
                  _setupCard(),
                  const SizedBox(height: 14),
                  _statsRow(),
                  const SizedBox(height: 14),
                  _emergenciesCard(),
                  const SizedBox(height: 14),
                  _messagesCard(),
                ],
              ),
            ),
    );
  }

  // ---------------- WhatsApp connection ----------------

  Widget _whatsAppCard() {
    final status = _sessionStatus;
    final gatewayConfigured = _gateway?['configured'] == true;
    final reachable = _gateway?['reachable'] == true;

    Widget body;
    if (_statusError != null && _status?['gateway'] == null) {
      body = _notice(_statusError!, error: true);
    } else if (!gatewayConfigured) {
      body = _notice('The WhatsApp gateway is not set up yet. Add OPENWA_URL and OPENWA_API_KEY on the server, then come back here to connect.');
    } else if (!reachable) {
      body = _notice('The WhatsApp gateway at ${_config?['openwaUrl']?['host'] ?? 'the server'} is not responding. Check that it is running.', error: true);
    } else if (status == 'ready') {
      final phone = _session?['phone']?.toString();
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.smartphone_rounded, color: AppColors.softGreen, size: 30),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(phone != null && phone.isNotEmpty ? '+$phone' : 'Connected',
                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppColors.deepNavy)),
                    Text(_session?['pushName']?.toString() ?? 'WhatsApp',
                        style: const TextStyle(color: AppColors.textSecondary, fontSize: 12)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: _busy != null ? null : _disconnect,
            icon: _busy == 'logout' ? _spinner() : const Icon(Icons.link_off_rounded, size: 18),
            label: const Text('Disconnect'),
            style: OutlinedButton.styleFrom(foregroundColor: AppColors.emergencyRed),
          ),
        ],
      );
    } else if (status == 'qr_ready') {
      body = Column(
        children: [
          Container(
            width: 230,
            height: 230,
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16), border: Border.all(color: AppColors.border)),
            child: _qrBytes != null ? Image.memory(_qrBytes!, fit: BoxFit.contain, gaplessPlayback: true) : const Center(child: CircularProgressIndicator()),
          ),
          const SizedBox(height: 12),
          const Text(
            'Scan with the WhatsApp number that should send SOS alerts:\n'
            'WhatsApp → Settings → Linked devices → Link a device.\n'
            'Use another phone to scan, or open this panel on another device. The code refreshes automatically.',
            textAlign: TextAlign.center,
            style: TextStyle(color: AppColors.textSecondary, fontSize: 12.5, height: 1.4),
          ),
        ],
      );
    } else if (status == 'initializing' || status == 'authenticating' || (status == 'created' && _session?['engineLoaded'] == true)) {
      body = Row(
        children: [
          _spinner(),
          const SizedBox(width: 10),
          Expanded(
            child: Text(status == 'authenticating' ? 'Linking your phone…' : 'Starting WhatsApp… the QR code will appear in a few seconds.',
                style: const TextStyle(color: AppColors.textSecondary)),
          ),
        ],
      );
    } else {
      final lastError = _session?['lastError']?.toString();
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (lastError != null && lastError.isNotEmpty) ...[_notice(lastError, error: true), const SizedBox(height: 10)],
          const Text('No WhatsApp is linked. SOS alerts and signup codes can\'t be sent until you connect one.',
              style: TextStyle(color: AppColors.textSecondary)),
          const SizedBox(height: 12),
          ElevatedButton.icon(
            onPressed: _busy != null ? null : _connect,
            icon: _busy == 'connect' ? _spinner(color: Colors.white) : const Icon(Icons.qr_code_2_rounded, size: 18),
            label: const Text('Connect WhatsApp'),
            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF25D366), foregroundColor: Colors.white),
          ),
        ],
      );
    }

    return _card(
      icon: Icons.chat_rounded,
      iconColor: const Color(0xFF128C7E),
      title: 'Admin WhatsApp',
      trailing: _statusChip(status, reachable: gatewayConfigured ? reachable : null),
      child: body,
    );
  }

  Widget _statusChip(String? status, {bool? reachable}) {
    String label = 'Not connected';
    Color color = AppColors.textSecondary;
    if (reachable == false) {
      label = 'Offline';
      color = AppColors.emergencyRed;
    } else if (status == 'ready') {
      label = 'Connected';
      color = AppColors.softGreen;
    } else if (status == 'qr_ready') {
      label = 'Scan QR';
      color = const Color(0xFFF59E0B);
    } else if (status == 'initializing' || status == 'authenticating') {
      label = 'Connecting';
      color = const Color(0xFFF59E0B);
    } else if (status == 'failed' || status == 'action_required') {
      label = 'Needs attention';
      color = AppColors.emergencyRed;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: color.withOpacity(0.12), borderRadius: BorderRadius.circular(10)),
      child: Text(label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w700)),
    );
  }

  // ---------------- Send message ----------------

  Widget _sendMessageCard() {
    final ready = _sessionStatus == 'ready';
    return _card(
      icon: Icons.send_rounded,
      iconColor: AppColors.deepNavy,
      title: 'Send a WhatsApp message',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            controller: _phoneController,
            keyboardType: TextInputType.phone,
            decoration: _inputDecoration('Mobile number (10 digits = +91)'),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _messageController,
            minLines: 2,
            maxLines: 5,
            decoration: _inputDecoration('Message (leave empty for a test message)'),
          ),
          const SizedBox(height: 12),
          ElevatedButton.icon(
            onPressed: !ready || _sending ? null : _sendMessage,
            icon: _sending ? _spinner(color: Colors.white) : const Icon(Icons.send_rounded, size: 18),
            label: Text(ready ? 'Send' : 'Connect WhatsApp first'),
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.deepNavy, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(vertical: 14)),
          ),
        ],
      ),
    );
  }

  // ---------------- Server setup checklist ----------------

  Widget _setupCard() {
    final c = _config;
    final overviewOk = _overview?['dataAvailable'] == true;
    return _card(
      icon: Icons.verified_user_rounded,
      iconColor: AppColors.deepNavy,
      title: 'Server setup',
      child: Column(
        children: [
          _checkRow('WhatsApp gateway URL', c?['openwaUrl']?['present'] == true, c?['openwaUrl']?['host']?.toString() ?? 'missing'),
          _checkRow('WhatsApp gateway key', c?['openwaApiKey']?['present'] == true,
              c?['openwaApiKey']?['last4'] != null ? '••••${c!['openwaApiKey']['last4']}' : 'missing'),
          _checkRow('Gateway online', _gateway?['reachable'] == true, _gateway == null ? '—' : (_gateway!['reachable'] == true ? 'online' : 'offline')),
          _checkRow('WhatsApp linked', _sessionStatus == 'ready', _sessionStatus ?? 'no session'),
          _checkRow('Firebase service account', c?['firebaseAdmin']?['present'] == true || overviewOk,
              c?['firebaseAdmin']?['present'] == true ? 'set' : 'missing (needed for SOS, signup codes, history)'),
          const SizedBox(height: 6),
          Text('Server: ${RakshaaApi.baseUrl}', style: const TextStyle(color: AppColors.textSecondary, fontSize: 11)),
        ],
      ),
    );
  }

  Widget _checkRow(String label, bool ok, String detail) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        children: [
          Icon(ok ? Icons.check_circle_rounded : Icons.cancel_rounded, size: 18, color: ok ? AppColors.softGreen : AppColors.emergencyRed),
          const SizedBox(width: 8),
          Expanded(child: Text(label, style: const TextStyle(color: AppColors.deepNavy, fontWeight: FontWeight.w600, fontSize: 13))),
          Flexible(
            child: Text(detail, textAlign: TextAlign.right, overflow: TextOverflow.ellipsis, maxLines: 2,
                style: const TextStyle(color: AppColors.textSecondary, fontSize: 12)),
          ),
        ],
      ),
    );
  }

  // ---------------- Stats, SOS alerts, message log ----------------

  Widget _statsRow() {
    final stats = _overview?['stats'] as Map<String, dynamic>?;
    if (stats == null) return const SizedBox.shrink();
    Widget tile(String label, Object? value, {bool danger = false}) => Expanded(
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16), border: Border.all(color: AppColors.border)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: const TextStyle(color: AppColors.textSecondary, fontSize: 11, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Text('${value ?? 0}',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: danger ? AppColors.emergencyRed : AppColors.deepNavy)),
              ],
            ),
          ),
        );
    return Row(
      children: [
        tile('Users', stats['users']),
        const SizedBox(width: 8),
        tile('Active SOS', stats['activeEmergencies'], danger: (stats['activeEmergencies'] ?? 0) > 0),
        const SizedBox(width: 8),
        tile('Failed msgs', stats['messagesFailed'], danger: (stats['messagesFailed'] ?? 0) > 0),
      ],
    );
  }

  Widget _emergenciesCard() {
    final list = (_overview?['emergencies'] as List?) ?? const [];
    return _card(
      icon: Icons.sos_rounded,
      iconColor: AppColors.emergencyRed,
      title: 'Recent SOS alerts',
      child: _overviewPlaceholder() ??
          (list.isEmpty
              ? const Text('No SOS alerts yet.', style: TextStyle(color: AppColors.textSecondary))
              : Column(
                  children: list.whereType<Map>().map((e) {
                    final active = e['status'] == 'active';
                    final wa = e['whatsapp'] as Map?;
                    final lat = e['latitude'];
                    final lng = e['longitude'];
                    return ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(active ? Icons.warning_amber_rounded : Icons.check_circle_outline_rounded,
                          color: active ? AppColors.emergencyRed : AppColors.softGreen),
                      title: Text('${e['userName'] ?? 'User'}${e['userPhone'] != null && e['userPhone'] != '' ? ' · ${e['userPhone']}' : ''}',
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                      subtitle: Text(
                        '${_time(e['startedAt'])} · ${active ? 'ACTIVE' : (e['status'] ?? '')}'
                        '${wa != null ? ' · WhatsApp ${wa['sent'] ?? 0} sent${(wa['failed'] ?? 0) > 0 ? ', ${wa['failed']} failed' : ''}' : ''}'
                        '${e['address'] != null ? '\n${e['address']}' : ''}',
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12),
                      ),
                      trailing: lat is num && lng is num
                          ? IconButton(
                              icon: const Icon(Icons.map_rounded, color: AppColors.deepNavy),
                              onPressed: () => launchUrl(Uri.parse('https://www.google.com/maps/search/?api=1&query=$lat,$lng'),
                                  mode: LaunchMode.externalApplication),
                            )
                          : null,
                    );
                  }).toList(),
                )),
    );
  }

  Widget _messagesCard() {
    final list = (_overview?['messages'] as List?) ?? const [];
    return _card(
      icon: Icons.history_rounded,
      iconColor: AppColors.deepNavy,
      title: 'WhatsApp message history',
      child: _overviewPlaceholder() ??
          (list.isEmpty
              ? const Text('No messages sent yet.', style: TextStyle(color: AppColors.textSecondary))
              : Column(
                  children: list.whereType<Map>().map((m) {
                    final sent = m['status'] == 'sent';
                    final kind = {'sos': 'SOS alert', 'otp': 'Signup code', 'test': 'Admin message'}[m['kind']] ?? 'Message';
                    final who = m['recipientName'] != null ? '${m['recipientName']} · +${m['recipientPhone']}' : '+${m['recipientPhone']}';
                    return ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(sent ? Icons.done_all_rounded : Icons.error_outline_rounded,
                          color: sent ? AppColors.softGreen : AppColors.emergencyRed),
                      title: Text('$kind → $who', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                      subtitle: Text(
                        '${_time(m['createdAt'])}${m['userName'] != null ? ' · by ${m['userName']}' : ''}\n'
                        '${sent ? (m['preview'] ?? '') : 'Failed: ${m['error'] ?? 'unknown error'}'}',
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12),
                      ),
                    );
                  }).toList(),
                )),
    );
  }

  /// Returns a notice when history can't be shown, or null when it can.
  Widget? _overviewPlaceholder() {
    if (_overviewError != null) return _notice(_overviewError!, error: true);
    if (_overview == null) return const Text('Loading…', style: TextStyle(color: AppColors.textSecondary));
    if (_overview!['dataAvailable'] != true) {
      return _notice(_overview!['reason']?.toString() ?? 'History is not available yet.');
    }
    return null;
  }

  // ---------------- Helpers ----------------

  String _time(Object? iso) {
    if (iso == null) return 'just now';
    final t = DateTime.tryParse(iso.toString());
    if (t == null) return '';
    return DateFormat('dd MMM, hh:mm a').format(t.toLocal());
  }

  Widget _card({required IconData icon, required Color iconColor, required String title, Widget? trailing, required Widget child}) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.border),
        boxShadow: [BoxShadow(color: AppColors.deepNavy.withOpacity(0.03), blurRadius: 10, offset: const Offset(0, 4))],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(color: iconColor.withOpacity(0.1), borderRadius: BorderRadius.circular(10)),
                child: Icon(icon, color: iconColor, size: 20),
              ),
              const SizedBox(width: 10),
              Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: AppColors.deepNavy))),
              if (trailing != null) trailing,
            ],
          ),
          const SizedBox(height: 14),
          child,
        ],
      ),
    );
  }

  Widget _notice(String text, {bool error = false}) {
    final color = error ? AppColors.emergencyRed : const Color(0xFFB45309);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: color.withOpacity(0.08), borderRadius: BorderRadius.circular(12), border: Border.all(color: color.withOpacity(0.25))),
      child: Text(text, style: TextStyle(color: color, fontSize: 13, fontWeight: FontWeight.w600, height: 1.35)),
    );
  }

  Widget _spinner({Color color = AppColors.deepNavy}) =>
      SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: color));

  InputDecoration _inputDecoration(String hint) => InputDecoration(
        hintText: hint,
        filled: true,
        fillColor: AppColors.surfaceSubtle,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: AppColors.border)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: AppColors.border)),
      );
}
