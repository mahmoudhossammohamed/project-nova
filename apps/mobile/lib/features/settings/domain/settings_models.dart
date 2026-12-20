/// A logged-in device (`GET /auth/sessions`).
class SessionView {
  /// Creates a session.
  const SessionView({
    required this.id,
    required this.deviceName,
    required this.isCurrent,
    this.ipAddress,
    this.createdAt,
    this.lastUsedAt,
  });

  /// Decodes the API JSON tolerantly.
  factory SessionView.fromJson(Map<String, dynamic> json) => SessionView(
    id: json['id'].toString(),
    deviceName: (json['deviceName'] as String?) ?? '',
    ipAddress: json['ipAddress'] as String?,
    createdAt: DateTime.tryParse('${json['createdAt']}'),
    lastUsedAt: DateTime.tryParse('${json['lastUsedAt']}'),
    isCurrent: json['isCurrent'] == true,
  );

  /// Session id.
  final String id;

  /// Device label (may be empty).
  final String deviceName;

  /// Last known IP.
  final String? ipAddress;

  /// Sign-in time.
  final DateTime? createdAt;

  /// Last refresh time.
  final DateTime? lastUsedAt;

  /// Whether this is the device in use.
  final bool isCurrent;
}

/// One channel pair of a notification group.
class ChannelPref {
  /// Creates the pair.
  const ChannelPref({this.inApp = true, this.push = true});

  /// Decodes `{inApp, push}`.
  factory ChannelPref.fromJson(Object? json) => json is Map
      ? ChannelPref(inApp: json['inApp'] != false, push: json['push'] != false)
      : const ChannelPref();

  /// Shown in the notifications list.
  final bool inApp;

  /// Delivered as a push.
  final bool push;

  /// Copy with changes.
  ChannelPref copyWith({bool? inApp, bool? push}) =>
      ChannelPref(inApp: inApp ?? this.inApp, push: push ?? this.push);

  /// Encodes the pair.
  Map<String, Object?> toJson() => {'inApp': inApp, 'push': push};
}

/// `GET /me/notification-preferences`.
class NotificationPrefs {
  /// Creates preferences.
  const NotificationPrefs(this.groups);

  /// Decodes the API JSON; absent groups default to on.
  factory NotificationPrefs.fromJson(Map<String, dynamic> json) =>
      NotificationPrefs({
        for (final g in groupKeys) g: ChannelPref.fromJson(json[g]),
      });

  /// Contract group keys in display order.
  static const groupKeys = [
    'likes',
    'comments',
    'followers',
    'mentions',
    'messages',
    'projects',
    'system',
  ];

  /// Group → channels.
  final Map<String, ChannelPref> groups;

  /// Channels of [group].
  ChannelPref of(String group) => groups[group] ?? const ChannelPref();

  /// Copy with [group] replaced.
  NotificationPrefs withGroup(String group, ChannelPref pref) =>
      NotificationPrefs({...groups, group: pref});

  /// Encodes all groups.
  Map<String, Object?> toJson() => {
    for (final e in groups.entries) e.key: e.value.toJson(),
  };
}

/// Verification request status (shape not fixed by the contract; parsed
/// tolerantly).
class VerificationStatus {
  /// Creates a status.
  const VerificationStatus({required this.status, this.note});

  /// Decodes the API JSON.
  factory VerificationStatus.fromJson(Map<String, dynamic> json) =>
      VerificationStatus(
        status: ((json['status'] as String?) ?? 'PENDING').toUpperCase(),
        note: (json['reviewNote'] ?? json['note'] ?? json['reason']) as String?,
      );

  /// `PENDING`, `APPROVED`, `REJECTED` or `REVOKED`.
  final String status;

  /// Reviewer note when present.
  final String? note;
}
