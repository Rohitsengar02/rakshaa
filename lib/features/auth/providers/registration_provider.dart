import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:rakshaa/core/services/rakshaa_api.dart';

class PriorityContact {
  final String name;
  final String mobile;
  final String relationship;

  PriorityContact({required this.name, required this.mobile, required this.relationship});
}

class TrustedContact {
  final String name;
  final String mobile;
  final String relationship;
  final bool useWhatsApp;
  final bool useSms;

  TrustedContact({
    required this.name,
    required this.mobile,
    this.relationship = 'Friend',
    this.useWhatsApp = true,
    this.useSms = true,
  });

  TrustedContact copyWith({
    String? name,
    String? mobile,
    String? relationship,
    bool? useWhatsApp,
    bool? useSms,
  }) {
    return TrustedContact(
      name: name ?? this.name,
      mobile: mobile ?? this.mobile,
      relationship: relationship ?? this.relationship,
      useWhatsApp: useWhatsApp ?? this.useWhatsApp,
      useSms: useSms ?? this.useSms,
    );
  }
}

class RegistrationData {
  final String fullName;
  final String age;
  final String gender;
  final String address;
  final String mobileNumber;
  final String email;
  final String password;
  final PriorityContact? priorityContact;
  final List<TrustedContact> trustedContacts;

  RegistrationData({
    this.fullName = '',
    this.age = '',
    this.gender = '',
    this.address = '',
    this.mobileNumber = '',
    this.email = '',
    this.password = '',
    this.priorityContact,
    this.trustedContacts = const [],
  });

  RegistrationData copyWith({
    String? fullName,
    String? age,
    String? gender,
    String? address,
    String? mobileNumber,
    String? email,
    String? password,
    PriorityContact? priorityContact,
    List<TrustedContact>? trustedContacts,
  }) {
    return RegistrationData(
      fullName: fullName ?? this.fullName,
      age: age ?? this.age,
      gender: gender ?? this.gender,
      address: address ?? this.address,
      mobileNumber: mobileNumber ?? this.mobileNumber,
      email: email ?? this.email,
      password: password ?? this.password,
      priorityContact: priorityContact ?? this.priorityContact,
      trustedContacts: trustedContacts ?? this.trustedContacts,
    );
  }
}

class RegistrationNotifier extends Notifier<RegistrationData> {
  // Signed challenge from /api/otp/send; sent back with the code to /api/otp/verify.
  String _otpChallenge = '';

  @override
  RegistrationData build() {
    return RegistrationData();
  }

  void updatePersonalInfo({
    String? fullName,
    String? age,
    String? gender,
    String? address,
    String? mobileNumber,
    String? email,
    String? password,
  }) {
    state = state.copyWith(
      fullName: fullName,
      age: age,
      gender: gender,
      address: address,
      mobileNumber: mobileNumber,
      email: email,
      password: password,
    );
  }

  void updatePriorityContact(PriorityContact contact) {
    state = state.copyWith(priorityContact: contact);
  }

  void addTrustedContact(TrustedContact contact) {
    state = state.copyWith(trustedContacts: [...state.trustedContacts, contact]);
  }

  void updateTrustedContact(int index, TrustedContact contact) {
    final updated = List<TrustedContact>.from(state.trustedContacts);
    updated[index] = contact;
    state = state.copyWith(trustedContacts: updated);
  }

  void removeTrustedContact(int index) {
    final updated = List<TrustedContact>.from(state.trustedContacts);
    updated.removeAt(index);
    state = state.copyWith(trustedContacts: updated);
  }

  void clear() {
    state = RegistrationData();
  }

  /// Asks the backend to WhatsApp a 6-digit code from the admin-linked number.
  /// The code is generated and checked on the server; it never reaches the app.
  /// Throws [RakshaaApiException] with a user-readable message on failure.
  Future<void> sendWhatsAppOtp() async {
    if (state.mobileNumber.trim().isEmpty) {
      throw const RakshaaApiException(400, 'Enter your mobile number first.');
    }
    final res = await RakshaaApi.post('/api/otp/send', {'phone': state.mobileNumber.trim()});
    _otpChallenge = res['challenge']?.toString() ?? '';
  }

  /// Returns normally when [otp] is correct; throws [RakshaaApiException] otherwise.
  Future<void> verifyWhatsAppOtp(String otp) async {
    await RakshaaApi.post('/api/otp/verify', {
      'phone': state.mobileNumber.trim(),
      'otp': otp.trim(),
      'challenge': _otpChallenge,
    });
  }
}

final registrationProvider = NotifierProvider<RegistrationNotifier, RegistrationData>(() {
  return RegistrationNotifier();
});
