/// Why content is reported (`ReportReason` in the API schema).
enum ReportReason {
  /// Spam or scams.
  spam('SPAM'),

  /// Harassment or bullying.
  harassment('HARASSMENT'),

  /// Hate speech.
  hateSpeech('HATE_SPEECH'),

  /// Violence.
  violence('VIOLENCE'),

  /// Nudity or sexual content.
  nudityOrSexual('NUDITY_OR_SEXUAL'),

  /// Misinformation.
  misinformation('MISINFORMATION'),

  /// Copyright infringement.
  copyright('COPYRIGHT'),

  /// Self-harm.
  selfHarm('SELF_HARM'),

  /// Impersonation.
  impersonation('IMPERSONATION'),

  /// Anything else.
  other('OTHER');

  const ReportReason(this.apiValue);

  /// Value sent to the API.
  final String apiValue;
}
