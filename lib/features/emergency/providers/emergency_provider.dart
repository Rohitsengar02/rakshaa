import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import '../models/emergency_session.dart';
import '../models/emergency_contact.dart';
import '../models/emergency_location.dart';
import '../../home/providers/home_provider.dart';
import '../../contacts/providers/contacts_provider.dart';
import 'package:rakshaa/core/services/app_location_service.dart';
import 'package:rakshaa/core/services/rakshaa_api.dart';

/// Result of sending WhatsApp alerts through the Rakshaa backend.
enum WhatsAppDispatchStatus { idle, sending, sent, partial, failed }

class WhatsAppDispatch {
  final WhatsAppDispatchStatus status;
  final int sent;
  final int total;
  final String? error;
  final Set<String> sentPhones;
  final Set<String> failedPhones;

  const WhatsAppDispatch({
    this.status = WhatsAppDispatchStatus.idle,
    this.sent = 0,
    this.total = 0,
    this.error,
    this.sentPhones = const {},
    this.failedPhones = const {},
  });
}

class EmergencyState {
  final EmergencySession? session;
  final EmergencyLocation? location;
  final List<EmergencyAlertContact> contacts;
  final WhatsAppDispatch whatsapp;

  const EmergencyState({
    this.session,
    this.location,
    this.contacts = const [],
    this.whatsapp = const WhatsAppDispatch(),
  });

  EmergencyState copyWith({
    EmergencySession? session,
    EmergencyLocation? location,
    List<EmergencyAlertContact>? contacts,
    WhatsAppDispatch? whatsapp,
  }) {
    return EmergencyState(
      session: session ?? this.session,
      location: location ?? this.location,
      contacts: contacts ?? this.contacts,
      whatsapp: whatsapp ?? this.whatsapp,
    );
  }
}

class EmergencyNotifier extends Notifier<EmergencyState> {
  bool _isDispatching = false;
  // contact id -> normalized phone, so backend results can be matched to the rows on screen.
  final Map<String, String> _phoneByContactId = {};

  @override
  EmergencyState build() {
    return const EmergencyState();
  }

  /// Same normalisation as the backend: digits with country code, 10-digit numbers get +91.
  static String normalizePhone(String rawPhone) {
    String clean = rawPhone.replaceAll(RegExp(r'\D'), '');
    if (clean.isEmpty) return '';
    if (clean.length == 10) {
      clean = '91$clean';
    } else if (clean.startsWith('0')) {
      clean = '91${clean.substring(1)}';
    }
    return clean;
  }

  Future<String> _getAddressFromCoordinates(double lat, double lng) async {
    if (lat == 0 && lng == 0) return "Location pending GPS lock";
    try {
      final response = await http.get(
        Uri.parse('https://nominatim.openstreetmap.org/reverse?format=json&lat=$lat&lon=$lng'),
        headers: {
          'User-Agent': 'RakshaaApp/1.0',
          'Accept': 'application/json',
        },
      ).timeout(const Duration(seconds: 2));

      if (response.statusCode == 200) {
        final data = jsonDecode(response.body);
        if (data != null && data['display_name'] != null) {
          return data['display_name'].toString();
        }
      }
    } catch (e) {
      debugPrint('Reverse geocode error: $e');
    }
    return "Lat: ${lat.toStringAsFixed(5)}, Lon: ${lng.toStringAsFixed(5)}";
  }

  /// Asks the backend to WhatsApp every trusted contact from the admin-linked number.
  /// The backend skips contacts already alerted for this emergency, so retrying is safe.
  Future<void> _dispatchWhatsAppAlerts({
    required String emergencyId,
    required double lat,
    required double lng,
    required String address,
  }) async {
    final whatsappPhones = _phoneByContactId.values.toSet();
    state = state.copyWith(
      whatsapp: WhatsAppDispatch(status: WhatsAppDispatchStatus.sending, total: whatsappPhones.length),
    );

    try {
      final res = await RakshaaApi.post(
        '/api/sos',
        {
          'emergencyId': emergencyId,
          if (lat != 0 && lng != 0) 'latitude': lat,
          if (lat != 0 && lng != 0) 'longitude': lng,
          'address': address,
        },
        authenticated: true,
        timeout: const Duration(seconds: 60),
      );
      _applyDispatchResult(res);
    } on RakshaaApiException catch (e) {
      debugPrint('[SOS] WhatsApp dispatch failed: $e');
      // A 502 with per-contact results means every send failed; show those results.
      if (e.body?['results'] is List) {
        _applyDispatchResult(e.body!);
        return;
      }
      _markContacts(sent: const {}, failed: whatsappPhones);
      state = state.copyWith(
        whatsapp: WhatsAppDispatch(
          status: WhatsAppDispatchStatus.failed,
          total: whatsappPhones.length,
          error: e.message,
          failedPhones: whatsappPhones,
        ),
      );
    }
  }

  void _applyDispatchResult(Map<String, dynamic> res) {
    final results = (res['results'] as List?) ?? const [];
    final sent = <String>{};
    final failed = <String>{};
    String? firstError;
    for (final r in results) {
      if (r is! Map) continue;
      final phone = r['phone']?.toString() ?? '';
      if (r['status'] == 'sent') {
        sent.add(phone);
      } else {
        failed.add(phone);
        firstError ??= r['error']?.toString();
      }
    }
    _markContacts(sent: sent, failed: failed);
    final total = sent.length + failed.length;
    state = state.copyWith(
      whatsapp: WhatsAppDispatch(
        status: failed.isEmpty
            ? WhatsAppDispatchStatus.sent
            : (sent.isEmpty ? WhatsAppDispatchStatus.failed : WhatsAppDispatchStatus.partial),
        sent: sent.length,
        total: total,
        error: firstError,
        sentPhones: sent,
        failedPhones: failed,
      ),
    );
  }

  void _markContacts({required Set<String> sent, required Set<String> failed}) {
    if (state.contacts.isEmpty) return;
    state = state.copyWith(
      contacts: state.contacts.map((c) {
        final phone = _phoneByContactId[c.id];
        // WhatsApp alerts are off for this contact, so nothing was sent to them.
        if (phone == null) return c.status == AlertStatus.sending ? c.copyWith(status: AlertStatus.failed) : c;
        if (sent.contains(phone)) return c.copyWith(status: AlertStatus.sent, updatedAt: DateTime.now());
        if (failed.contains(phone)) return c.copyWith(status: AlertStatus.failed, updatedAt: DateTime.now());
        // Not in the backend's results (invalid number, or over the 10-contact limit).
        return c.status == AlertStatus.sending ? c.copyWith(status: AlertStatus.failed) : c;
      }).toList(),
    );
  }

  /// Re-sends to contacts that weren't reached (e.g. after the admin reconnects WhatsApp).
  Future<void> retryWhatsAppAlerts() async {
    final id = _activeSessionId;
    if (id == null || _isDispatching) return;
    _isDispatching = true;
    try {
      await _dispatchWhatsAppAlerts(
        emergencyId: id,
        lat: state.location?.latitude ?? 0,
        lng: state.location?.longitude ?? 0,
        address: state.location?.area ?? '',
      );
    } finally {
      _isDispatching = false;
    }
  }

  String? _activeSessionId;

  Future<void> startEmergency({bool forceRestart = false}) async {
    final isCurrentlyActive = state.session?.status == EmergencyStatus.active;

    if (forceRestart || !isCurrentlyActive) {
      _isDispatching = false;
      _phoneByContactId.clear();
      _activeSessionId = "em_${DateTime.now().millisecondsSinceEpoch}";

      // Immediately activate session in state so any rapid subsequent calls know emergency is active
      state = state.copyWith(
        session: EmergencySession(
          id: _activeSessionId!,
          startedAt: DateTime.now(),
          status: EmergencyStatus.active,
        ),
        whatsapp: const WhatsAppDispatch(),
      );
    }

    if (_isDispatching) {
      debugPrint('[Emergency] Alert dispatch already in progress. Ignoring duplicate trigger.');
      return;
    }
    _isDispatching = true;

    try {
      final List<EmergencyAlertContact> realContacts = [];
      final Set<String> registeredPhones = {};

      // 1. Gather contacts from contactsProvider (Contacts Screen)
      final contactsState = ref.read(contactsProvider);
      for (final c in contactsState.contacts) {
        final clean = normalizePhone(c.phone);
        if (clean.isNotEmpty && !registeredPhones.contains(clean)) {
          final displayName = c.name.isNotEmpty ? c.name : (c.isPriority ? 'Priority Contact' : 'Trusted Contact');
          realContacts.add(
            EmergencyAlertContact(
              id: c.id,
              name: displayName,
              label: c.isPriority ? 'Priority' : (c.relationship.isNotEmpty ? c.relationship : 'Trusted'),
              status: AlertStatus.sending,
              message: "Message + Location",
              updatedAt: DateTime.now(),
            ),
          );
          registeredPhones.add(clean);
          if (c.isWhatsAppEnabled != false) {
            _phoneByContactId[c.id] = clean;
          }
        }
      }

      // 2. Always fetch latest contacts directly from Firestore to ensure any newly added contacts are merged
      try {
        final user = FirebaseAuth.instance.currentUser;
        if (user != null) {
          final doc = await FirebaseFirestore.instance.collection('users').doc(user.uid).get();
          if (doc.exists) {
            final data = doc.data()!;
            final pData = data['priorityContact'] as Map<String, dynamic>?;
            if (pData != null && (pData['phone'] != null || pData['mobile'] != null)) {
              final pPhone = (pData['phone'] ?? pData['mobile'] ?? '').toString();
              final clean = normalizePhone(pPhone);
              if (clean.isNotEmpty && !registeredPhones.contains(clean)) {
                final displayName = (pData['name'] ?? 'Priority Contact').toString();
                realContacts.add(
                  EmergencyAlertContact(
                    id: "priority",
                    name: displayName,
                    label: "Priority",
                    status: AlertStatus.sending,
                    message: "Message + Location",
                    updatedAt: DateTime.now(),
                  ),
                );
                registeredPhones.add(clean);
                _phoneByContactId['priority'] = clean;
              }
            }

            final tc = data['trustedContacts'] as List<dynamic>?;
            if (tc != null) {
              for (int i = 0; i < tc.length; i++) {
                final c = tc[i] as Map<String, dynamic>;
                final cPhone = (c['phone'] ?? c['mobile'] ?? '').toString();
                final clean = normalizePhone(cPhone);
                if (clean.isNotEmpty && !registeredPhones.contains(clean)) {
                  final cName = (c['name'] ?? 'Trusted Contact').toString();
                  realContacts.add(
                    EmergencyAlertContact(
                      id: "contact_$i",
                      name: cName,
                      label: c['relationship'] ?? 'Trusted',
                      status: AlertStatus.sending,
                      message: "Message + Location",
                      updatedAt: DateTime.now(),
                    ),
                  );
                  registeredPhones.add(clean);
                  if (c['hasWhatsApp'] != false) {
                    _phoneByContactId["contact_$i"] = clean;
                  }
                }
              }
            }
          }
        }
      } catch (e) {
        debugPrint("Error fetching direct contacts from firestore: $e");
      }

      // Get current live position or cached position
      double lat = state.location?.latitude ?? 0.0;
      double lng = state.location?.longitude ?? 0.0;
      if (lat == 0 || lng == 0) {
        final cached = AppLocationService.currentLocation;
        if (cached.latitude != 0 && cached.longitude != 0 && cached != AppLocationService.defaultDelhi) {
          lat = cached.latitude;
          lng = cached.longitude;
        }
      }

      String address = state.location?.area ?? "Acquiring live location...";

      // If lat/lng was 0, attempt fast hardware cache check
      if (lat == 0 || lng == 0) {
        try {
          final pos = await Geolocator.getLastKnownPosition();
          if (pos != null && pos.latitude != 0 && pos.longitude != 0) {
            lat = pos.latitude;
            lng = pos.longitude;
          }
        } catch (e) {
          debugPrint("Error fetching GPS in startEmergency: $e");
        }
      }

      if (lat != 0 && lng != 0 && (address.contains("Locat") || address.contains("Acquir") || address.startsWith("Lat:"))) {
        address = await _getAddressFromCoordinates(lat, lng);
      }

      state = state.copyWith(
        session: state.session?.copyWith(status: EmergencyStatus.active) ?? EmergencySession(
          id: _activeSessionId ?? "em_${DateTime.now().millisecondsSinceEpoch}",
          startedAt: DateTime.now(),
          status: EmergencyStatus.active,
        ),
        location: EmergencyLocation(
          area: address,
          latitude: lat,
          longitude: lng,
          status: LocationShareStatus.live,
          updatedAt: DateTime.now(),
        ),
        contacts: realContacts,
      );

      // Write the emergency record first so the admin panel sees it even if WhatsApp fails.
      await _syncEmergencyToFirestore("active", realContacts.length, lat, lng, address);

      // Send WhatsApp alerts through the backend (admin-linked WhatsApp via OpenWA).
      if (_phoneByContactId.isNotEmpty && _activeSessionId != null) {
        await _dispatchWhatsAppAlerts(emergencyId: _activeSessionId!, lat: lat, lng: lng, address: address);
      } else {
        state = state.copyWith(
          whatsapp: const WhatsAppDispatch(
            status: WhatsAppDispatchStatus.failed,
            error: 'No trusted contacts with WhatsApp alerts. Add contacts so they can be alerted.',
          ),
        );
      }

    } finally {
      _isDispatching = false;
    }
  }

  Future<void> _syncEmergencyToFirestore(String status, int notifiedCount, [double? lat, double? lng, String? address]) async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user != null) {
        final docId = state.session?.id;
        if (docId != null) {
          final userProfile = ref.read(userProfileProvider).value;
          await FirebaseFirestore.instance.collection('emergencies').doc(docId).set({
            'userId': user.uid,
            'userName': userProfile?['fullName'] ?? 'Unknown User',
            'userPhone': userProfile?['mobileNumber'] ?? '',
            'status': status,
            'startedAt': state.session?.startedAt ?? DateTime.now(),
            'resolvedAt': status == 'resolved' ? DateTime.now() : null,
            'notifiedCount': notifiedCount,
            'latitude': lat ?? state.location?.latitude,
            'longitude': lng ?? state.location?.longitude,
            'address': address ?? state.location?.area,
          }, SetOptions(merge: true));
        }
      }
    } catch (e) {
      debugPrint("Error syncing emergency to firestore: $e");
    }
  }

  void updateContactStatus(String id, AlertStatus newStatus) {
    if (state.contacts.isEmpty) return;
    
    final updatedContacts = state.contacts.map((contact) {
      if (contact.id == id) {
        return contact.copyWith(status: newStatus, updatedAt: DateTime.now());
      }
      return contact;
    }).toList();
    
    state = state.copyWith(contacts: updatedContacts);
  }

  void updateLocationTimestamp() {
    if (state.location != null) {
      state = state.copyWith(
        location: state.location!.copyWith(updatedAt: DateTime.now()),
      );
    }
  }

  void resolveEmergency() {
    _isDispatching = false;
    _activeSessionId = null;

    if (state.session != null) {
      state = state.copyWith(
        session: state.session!.copyWith(status: EmergencyStatus.resolved),
      );
      // SYNC TO FIRESTORE
      _syncEmergencyToFirestore("resolved", state.contacts.length);
    }
  }

  Future<void> updateLocation(double latitude, double longitude) async {
    if (latitude == 0 && longitude == 0) return;

    String currentArea = state.location?.area ?? "Acquiring live location...";
    // If area is not resolved yet or default placeholder, resolve it
    if (latitude != 0 && longitude != 0 && (currentArea.contains("Locat") || currentArea.contains("Acquir") || currentArea.startsWith("Lat:"))) {
      currentArea = await _getAddressFromCoordinates(latitude, longitude);
    }

    state = state.copyWith(
      location: EmergencyLocation(
        area: currentArea,
        latitude: latitude,
        longitude: longitude,
        status: state.location?.status ?? LocationShareStatus.live,
        updatedAt: DateTime.now(),
      )
    );
    
    // Sync location to the active emergency record (WhatsApp alerts are sent once per emergency)
    if (state.session?.status == EmergencyStatus.active) {
      _syncEmergencyToFirestore("active", state.contacts.length, latitude, longitude, currentArea);
    }
  }
}

final emergencyProvider = NotifierProvider<EmergencyNotifier, EmergencyState>(() {
  return EmergencyNotifier();
});
