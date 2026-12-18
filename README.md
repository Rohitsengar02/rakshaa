# rakshaa

A new Flutter project.

## Getting Started

This project is a starting point for a Flutter application.

A few resources to get you started if this is your first Flutter project:

- [Learn Flutter](https://docs.flutter.dev/get-started/learn-flutter)
- [Write your first Flutter app](https://docs.flutter.dev/get-started/codelab)
- [Flutter learning resources](https://docs.flutter.dev/reference/learning-resources)

For help getting started with Flutter development, view the
[online documentation](https://docs.flutter.dev/), which offers tutorials,
samples, guidance on mobile development, and a full API reference.

## WhatsApp alerts (OpenWA)

SOS alerts and signup codes are sent on WhatsApp from one number the admin links in the
admin panel (**WhatsApp Center**). Sending goes through the website backend
(`rakshaa_web/website/src/app/api`) and a self-hosted [OpenWA](https://github.com/rmyndharis/OpenWA)
gateway, so the app holds no WhatsApp keys.

- Gateway setup and admin linking: [`rakshaa_web/openwa-gateway/README.md`](rakshaa_web/openwa-gateway/README.md)
- Backend env vars: [`rakshaa_web/website/.env.example`](rakshaa_web/website/.env.example)
- The app calls `https://rakshaa.app` by default. For another backend:
  `flutter run --dart-define=RAKSHAA_API_URL=https://your-domain`
