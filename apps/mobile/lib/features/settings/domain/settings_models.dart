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

/// A verification request as shown to its owner (`request` of
/// `GET /me/verification`; shape parsed tolerantly).
class VerificationStatus {
  /// Creates a status.
  const VerificationStatus({
    required this.status,
    this.id,
    this.note,
    this.isAppeal = false,
    this.canAppeal = false,
    this.expiresAt,
  });

  /// Decodes the API JSON.
  factory VerificationStatus.fromJson(Map<String, dynamic> json) =>
      VerificationStatus(
        status: ((json['status'] as String?) ?? 'PENDING').toUpperCase(),
        id: json['id']?.toString(),
        note: (json['reviewNote'] ?? json['note'] ?? json['reason']) as String?,
        isAppeal: json['isAppeal'] == true,
        canAppeal: json['canAppeal'] == true,
        expiresAt: json['expiresAt'] is String
            ? DateTime.tryParse(json['expiresAt'] as String)
            : null,
      );

  /// Request id (target of `POST /me/verification/:id/appeal`).
  final String? id;

  /// `PENDING`, `APPROVED`, `REJECTED` or `REVOKED`.
  final String status;

  /// Reviewer note when present.
  final String? note;

  /// This request is itself an appeal of an earlier rejection.
  final bool isAppeal;

  /// A rejected request can still be appealed (once, within the window).
  final bool canAppeal;

  /// When the request or granted verification lapses, if it does.
  final DateTime? expiresAt;
}

/// Verification levels reached by the account (`levels` of
/// `GET /me/verification`).
class VerificationLevels {
  /// Creates the levels.
  const VerificationLevels({
    this.email = false,
    this.phone = false,
    this.creator = false,
    this.business = false,
    this.badge = false,
  });

  /// Decodes the API JSON; absent levels count as not reached.
  factory VerificationLevels.fromJson(Map<String, dynamic> json) =>
      VerificationLevels(
        email: json['email'] == true,
        phone: json['phone'] == true,
        creator: json['creator'] == true,
        business: json['business'] == true,
        badge: json['badge'] == true,
      );

  /// E-mail address confirmed.
  final bool email;

  /// Phone number confirmed.
  final bool phone;

  /// Approved creator account.
  final bool creator;

  /// Approved business account.
  final bool business;

  /// Verified badge granted.
  final bool badge;
}

/// `GET /me/verification`: account type, levels and the latest request.
class VerificationOverview {
  /// Creates an overview.
  const VerificationOverview({
    this.accountType = 'PERSONAL',
    this.levels = const VerificationLevels(),
    this.request,
  });

  /// Decodes the API JSON. A body without `request`/`levels` is the older
  /// flat shape (the request itself, or empty when none exists).
  factory VerificationOverview.fromJson(Map<String, dynamic> json) {
    if (!json.containsKey('request') && !json.containsKey('levels')) {
      return VerificationOverview(
        request: json.isEmpty ? null : VerificationStatus.fromJson(json),
      );
    }
    final levels = json['levels'];
    final request = json['request'];
    return VerificationOverview(
      accountType: (json['accountType'] as String?) ?? 'PERSONAL',
      levels: levels is Map<String, dynamic>
          ? VerificationLevels.fromJson(levels)
          : const VerificationLevels(),
      request: request is Map<String, dynamic>
          ? VerificationStatus.fromJson(request)
          : null,
    );
  }

  /// `PERSONAL`, `CREATOR` or `BUSINESS`.
  final String accountType;

  /// Levels reached so far.
  final VerificationLevels levels;

  /// The latest request, `null` when none was ever filed.
  final VerificationStatus? request;
}
