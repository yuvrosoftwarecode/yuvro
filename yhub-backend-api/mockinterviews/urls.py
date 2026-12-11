from django.urls import path, include
from rest_framework.routers import DefaultRouter

from .views import MockInterviewViewSet, MockInterviewSubmissionViewSet
from .test_stt.tts_views import test_mock_interview_tts
from .test_views import TestMockInterviewViewSet, TestMockInterviewSubmissionViewSet
from .test_ai_interview.question_bank import run_view as test_question_bank_run

router = DefaultRouter()
router.register(r'mock-interviews', MockInterviewViewSet, basename='mock-interview')
router.register(r'interview/submissions', MockInterviewSubmissionViewSet, basename='mock-interview-submission')
router.register(r'mock-interview-submissions', MockInterviewSubmissionViewSet, basename='mock-interview-submissions')
# Test mock interview: same code as above, using mockinterviews/test_ai_interview (changes are tried here first)
router.register(r'test-mock-interviews', TestMockInterviewViewSet, basename='test-mock-interview')
router.register(r'test-mock-interview-submissions', TestMockInterviewSubmissionViewSet, basename='test-mock-interview-submissions')

urlpatterns = [
    # Test mock interview: Alex's voice via Sarvam AI text-to-speech
    path('test-mock-interview/tts/', test_mock_interview_tts, name='test-mock-interview-tts'),
    # Test mock interview: internal - starts question generation in the voice service (signed, not public)
    path('test-question-bank/run-v3/', test_question_bank_run, name='test-question-bank-run'),  # TEST: path changes with the generator version
    path('', include(router.urls)),
]
