import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/core/utils/validators.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/domain/usecases/check_username_availability.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/profile/data/profile_repository.dart';
import 'package:nova_app/features/profile/presentation/profile_providers.dart';
import 'package:nova_app/shared/forms/field_rules.dart';
import 'package:nova_app/shared/models/profile_fields.dart';
import 'package:nova_app/shared/widgets/tags_field.dart';

/// Which availability message to show under the username field.
enum UsernameStatus {
  /// Unchanged or not checked.
  idle,

  /// Request in flight.
  checking,

  /// Free.
  available,

  /// Taken or reserved.
  unavailable,

  /// The check failed (network); saving still validates server-side.
  failed,
}

/// Edit profile: all [ProfileFields], username (with availability check) and
/// avatar / cover upload.
class EditProfileScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const EditProfileScreen({super.key});

  @override
  ConsumerState<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends ConsumerState<EditProfileScreen>
    with FormSubmission<EditProfileScreen> {
  static const _maxBio = 300;
  static const _maxSocialLinks = 10;
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _username;
  late final TextEditingController _bio;
  late final TextEditingController _location;
  late final TextEditingController _website;
  late final TextEditingController _title;
  late List<String> _skills;
  late List<String> _interests;
  late List<({TextEditingController platform, TextEditingController url})>
  _links;
  late final String _originalUsername;
  late final Map<String, String> _initialFields;
  Timer? _debounce;
  int _checkId = 0;
  UsernameStatus _usernameStatus = UsernameStatus.idle;
  bool _uploadingAvatar = false;
  bool _uploadingCover = false;

  @override
  void initState() {
    super.initState();
    final me = ref.read(currentUserProvider)!;
    final p = me.profile;
    _originalUsername = me.username;
    _name = TextEditingController(text: p.displayName);
    _username = TextEditingController(text: me.username);
    _bio = TextEditingController(text: p.bio);
    _location = TextEditingController(text: p.location);
    _website = TextEditingController(text: p.website);
    _title = TextEditingController(text: p.professionalTitle);
    _skills = [...p.skills];
    _interests = [...p.interests];
    _links = [
      for (final l in p.socialLinks)
        (
          platform: TextEditingController(text: l.platform),
          url: TextEditingController(text: l.url),
        ),
    ];
    _initialFields = {
      for (final MapEntry(:key, :value) in _fields().entries)
        key: jsonEncode(value),
    };
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final c in [_name, _username, _bio, _location, _website, _title]) {
      c.dispose();
    }
    for (final l in _links) {
      l.platform.dispose();
      l.url.dispose();
    }
    super.dispose();
  }

  void _onUsernameChanged(String value) {
    _debounce?.cancel();
    final username = value.trim().toLowerCase();
    final id = ++_checkId;
    if (username == _originalUsername || username.isEmpty) {
      setState(() => _usernameStatus = UsernameStatus.idle);
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 500), () async {
      setState(() => _usernameStatus = UsernameStatus.checking);
      UsernameStatus status;
      try {
        final result = await ref.read(checkUsernameAvailabilityProvider)(
          username,
        );
        status = switch (result) {
          UsernameAvailable() => UsernameStatus.available,
          UsernameUnavailable() => UsernameStatus.unavailable,
          UsernameInvalid() => UsernameStatus.idle,
        };
      } on AppFailure {
        status = UsernameStatus.failed;
      }
      if (!mounted || id != _checkId) return;
      setState(() => _usernameStatus = status);
    });
  }

  Future<void> _pickImage({required bool avatar}) async {
    final picked = await ref.read(imagePickerServiceProvider).pickImage();
    if (picked == null || !mounted) return;
    setState(() => avatar ? _uploadingAvatar = true : _uploadingCover = true);
    try {
      final uploaded = await ref
          .read(mediaUploaderProvider)
          .uploadImage(picked, purpose: avatar ? 'AVATAR' : 'PROFILE_COVER');
      final repo = ref.read(profileRepositoryProvider);
      if (avatar) {
        await repo.setAvatar(uploaded.uploadId);
      } else {
        await repo.setCover(uploaded.uploadId);
      }
      await ref.read(authControllerProvider.notifier).refreshMe();
    } on AppFailure catch (failure) {
      if (mounted) NovaSnack.failure(context, failure);
    } finally {
      if (mounted) {
        setState(
          () => avatar ? _uploadingAvatar = false : _uploadingCover = false,
        );
      }
    }
  }

  Future<void> _removeImage({required bool avatar}) async {
    setState(() => avatar ? _uploadingAvatar = true : _uploadingCover = true);
    try {
      final repo = ref.read(profileRepositoryProvider);
      await (avatar ? repo.removeAvatar() : repo.removeCover());
      await ref.read(authControllerProvider.notifier).refreshMe();
    } on AppFailure catch (failure) {
      if (mounted) NovaSnack.failure(context, failure);
    } finally {
      if (mounted) {
        setState(
          () => avatar ? _uploadingAvatar = false : _uploadingCover = false,
        );
      }
    }
  }

  String? _nullIfBlank(String value) {
    final text = value.trim();
    return text.isEmpty ? null : text;
  }

  /// The editable profile fields as they would be sent.
  Map<String, Object?> _fields() => {
    'displayName': _name.text.trim(),
    'bio': _nullIfBlank(_bio.text),
    'location': _nullIfBlank(_location.text),
    'website': _nullIfBlank(_website.text),
    'professionalTitle': _nullIfBlank(_title.text),
    'skills': _skills,
    'interests': _interests,
    'socialLinks': [
      for (final l in _links)
        if (l.url.text.trim().isNotEmpty)
          SocialLink(
            platform: l.platform.text.trim().isEmpty
                ? 'link'
                : l.platform.text.trim(),
            url: l.url.text.trim(),
          ).toJson(),
    ],
  };

  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    if (_usernameStatus == UsernameStatus.unavailable ||
        _usernameStatus == UsernameStatus.checking) {
      return;
    }
    final username = _username.text.trim().toLowerCase();
    final ok = await submit(() async {
      final repo = ref.read(profileRepositoryProvider);
      // Only what was edited: the form may be older than the server's copy
      // (it can open from the profile saved on this device).
      final changes = {
        for (final MapEntry(:key, :value) in _fields().entries)
          if (jsonEncode(value) != _initialFields[key]) key: value,
      };
      if (changes.isNotEmpty) await repo.updateProfile(changes);
      if (username != _originalUsername) await repo.changeUsername(username);
      await ref.read(authControllerProvider.notifier).refreshMe();
      ref.invalidate(profileProvider(_originalUsername));
      ref.invalidate(profileProvider(username));
    });
    if (ok && mounted) {
      NovaSnack.success(context, context.l10n.editProfileSaved);
      context.pop();
    }
  }

  String? _usernameHelper(AppLocalizations l10n) {
    switch (_usernameStatus) {
      case UsernameStatus.checking:
        return l10n.usernameChecking;
      case UsernameStatus.available:
        return l10n.usernameAvailable(_username.text.trim());
      case UsernameStatus.unavailable:
        return l10n.usernameTaken;
      case UsernameStatus.failed:
        return l10n.usernameCheckFailed;
      case UsernameStatus.idle:
        return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final v = FormValidators(l10n);
    final me = ref.watch(currentUserProvider);
    final nameLabel = _name.text.isEmpty ? _originalUsername : _name.text;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.editProfileTitle)),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: NovaSpacing.page.add(
              const EdgeInsets.symmetric(vertical: NovaSpacing.lg),
            ),
            children: [
              MaxContentWidth(
                maxWidth: NovaSizes.maxFormWidth,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (hasGeneralFailure) ...[
                      NovaBanner.failure(context, failure!),
                      const SizedBox(height: NovaSpacing.lg),
                    ],
                    _CoverAvatar(
                      coverUrl: me?.profile.coverUrl,
                      avatarUrl: me?.profile.avatarUrl,
                      name: nameLabel,
                      uploadingAvatar: _uploadingAvatar,
                      uploadingCover: _uploadingCover,
                      onPickAvatar: () => _pickImage(avatar: true),
                      onPickCover: () => _pickImage(avatar: false),
                      onRemoveAvatar: me?.profile.avatarUrl == null
                          ? null
                          : () => _removeImage(avatar: true),
                      onRemoveCover: me?.profile.coverUrl == null
                          ? null
                          : () => _removeImage(avatar: false),
                    ),
                    const SizedBox(height: NovaSpacing.xl),
                    NovaTextField(
                      label: l10n.fieldDisplayName,
                      controller: _name,
                      validator: v.displayName,
                      errorText: serverError('displayName'),
                      maxLength: Validators.displayNameMaxLength,
                      textCapitalization: TextCapitalization.words,
                      onChanged: (_) => setState(() {}),
                    ),
                    NovaTextField(
                      label: l10n.fieldUsername,
                      controller: _username,
                      forceLtr: true,
                      validator: v.username,
                      errorText: serverError('username'),
                      maxLength: Validators.usernameMaxLength,
                      onChanged: _onUsernameChanged,
                      helper: _usernameHelper(l10n),
                    ),
                    NovaTextField(
                      label: l10n.fieldBio,
                      controller: _bio,
                      maxLines: 4,
                      maxLength: _maxBio,
                      validator: (s) => FieldRules.maxLength(l10n, s, _maxBio),
                      errorText: serverError('bio'),
                    ),
                    NovaTextField(
                      label: l10n.fieldProfessionalTitle,
                      controller: _title,
                      maxLength: 80,
                      errorText: serverError('professionalTitle'),
                    ),
                    NovaTextField(
                      label: l10n.fieldLocation,
                      controller: _location,
                      maxLength: 80,
                      errorText: serverError('location'),
                    ),
                    NovaTextField(
                      label: l10n.fieldWebsite,
                      controller: _website,
                      forceLtr: true,
                      keyboardType: TextInputType.url,
                      validator: (s) => FieldRules.httpsUrl(l10n, s),
                      errorText: serverError('website'),
                    ),
                    const SizedBox(height: NovaSpacing.md),
                    TagsField(
                      label: l10n.profileSkills,
                      values: _skills,
                      onChanged: (v) => setState(() => _skills = v),
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    TagsField(
                      label: l10n.profileInterests,
                      values: _interests,
                      onChanged: (v) => setState(() => _interests = v),
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    Text(
                      l10n.editProfileSocialLinks,
                      style: context.text.titleSmall,
                    ),
                    for (var i = 0; i < _links.length; i++)
                      Row(
                        key: ObjectKey(_links[i]),
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            flex: 2,
                            child: NovaTextField(
                              label: l10n.fieldPlatform,
                              controller: _links[i].platform,
                              maxLength: 30,
                            ),
                          ),
                          const SizedBox(width: NovaSpacing.sm),
                          Expanded(
                            flex: 3,
                            child: NovaTextField(
                              label: l10n.fieldUrl,
                              controller: _links[i].url,
                              forceLtr: true,
                              keyboardType: TextInputType.url,
                              validator: (s) => FieldRules.httpsUrl(l10n, s),
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: IconButton(
                              tooltip: l10n.editProfileRemoveLink,
                              icon: const Icon(Icons.delete_outline_rounded),
                              onPressed: () => setState(() {
                                final removed = _links.removeAt(i);
                                removed.platform.dispose();
                                removed.url.dispose();
                              }),
                            ),
                          ),
                        ],
                      ),
                    if (_links.length < _maxSocialLinks)
                      Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: TextButton.icon(
                          icon: const Icon(Icons.add_rounded),
                          label: Text(l10n.editProfileAddLink),
                          onPressed: () => setState(
                            () => _links.add((
                              platform: TextEditingController(),
                              url: TextEditingController(),
                            )),
                          ),
                        ),
                      ),
                    const SizedBox(height: NovaSpacing.xl),
                    NovaButton(
                      label: l10n.commonSave,
                      isLoading: isSubmitting,
                      onPressed: _save,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CoverAvatar extends StatelessWidget {
  const _CoverAvatar({
    required this.coverUrl,
    required this.avatarUrl,
    required this.name,
    required this.uploadingAvatar,
    required this.uploadingCover,
    required this.onPickAvatar,
    required this.onPickCover,
    required this.onRemoveAvatar,
    required this.onRemoveCover,
  });

  final String? coverUrl;
  final String? avatarUrl;
  final String name;
  final bool uploadingAvatar;
  final bool uploadingCover;
  final VoidCallback onPickAvatar;
  final VoidCallback onPickCover;
  final VoidCallback? onRemoveAvatar;
  final VoidCallback? onRemoveCover;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: NovaRadii.lgAll,
          child: SizedBox(
            height: 130,
            child: Stack(
              fit: StackFit.expand,
              children: [
                ExcludeSemantics(
                  child: coverUrl == null
                      ? ColoredBox(color: colors.surfaceContainerHighest)
                      : NovaNetworkImage(url: coverUrl!),
                ),
                if (uploadingCover)
                  const Center(child: CircularProgressIndicator()),
              ],
            ),
          ),
        ),
        Wrap(
          spacing: NovaSpacing.sm,
          children: [
            TextButton.icon(
              icon: const Icon(Icons.image_outlined),
              label: Text(l10n.editProfileChangeCover),
              onPressed: uploadingCover ? null : onPickCover,
            ),
            if (onRemoveCover != null)
              TextButton(
                onPressed: uploadingCover ? null : onRemoveCover,
                child: Text(l10n.editProfileRemoveCover),
              ),
          ],
        ),
        Row(
          children: [
            Stack(
              alignment: Alignment.center,
              children: [
                NovaAvatar(name: name, imageUrl: avatarUrl, size: 80),
                if (uploadingAvatar) const CircularProgressIndicator(),
              ],
            ),
            const SizedBox(width: NovaSpacing.lg),
            Expanded(
              child: Wrap(
                spacing: NovaSpacing.sm,
                children: [
                  TextButton.icon(
                    icon: const Icon(Icons.photo_camera_outlined),
                    label: Text(l10n.editProfileChangeAvatar),
                    onPressed: uploadingAvatar ? null : onPickAvatar,
                  ),
                  if (onRemoveAvatar != null)
                    TextButton(
                      onPressed: uploadingAvatar ? null : onRemoveAvatar,
                      child: Text(l10n.editProfileRemoveAvatar),
                    ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}
