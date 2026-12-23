const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        minlength: 3,
        maxlength: 20
    },
    password: {
        type: String,
        required: true
    },
    nickname: {
        type: String,
        required: true,
        trim: true,
        minlength: 1,
        maxlength: 12
    },
    // 계정 분실 대비 보안 질문 & 답변
    securityQuestion: {
        type: String,
        default: '내가 가장 좋아하는 곡이나 아티스트는?'
    },
    securityAnswer: {
        type: String,
        default: ''
    },
    // 콩나물무침 3D 라운지 프로필 & 아바타 설정
    profile: {
        // 주력 악기 또는 청취자 포지션
        instrument: {
            type: String,
            enum: ['acoustic', 'electric', 'bass', 'classical', 'ukulele', 'listener'],
            default: 'acoustic'
        },
        // 한 줄 소개 / 상태 메시지 (예: "오시오 코타로 연습 중", "편하게 들으러 왔어요")
        bio: {
            type: String,
            default: '',
            maxlength: 60
        },
        // 아바타 외형 커스텀 (추후 .glb 3D 에셋 모델 교체 대비 필드 포함)
        avatar: {
            shirtColor: { type: String, default: '#f59e0b' },
            pantsColor: { type: String, default: '#334155' },
            hairColor: { type: String, default: '#1e1b18' },
            skinColor: { type: String, default: '#f4cba4' },
            modelKey: { type: String, default: 'default' }
        },
        // 오디오 & 카메라 개인 편의 설정
        prefs: {
            // 폰 스피커 유저용: 연주모드 ON 동안 다른 사람 소리 자동 음소거
            muteOthersInPerf: { type: Boolean, default: false },
            // 기본 카메라 시점 (3인칭 / 1인칭 / 쿼터뷰)
            cameraMode: {
                type: String,
                enum: ['third', 'first', 'quarter'],
                default: 'third'
            }
        }
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('User', userSchema);